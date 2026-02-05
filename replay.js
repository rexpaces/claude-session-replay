#!/usr/bin/env node

import { readFileSync, existsSync, unlinkSync } from 'fs';
import { spawn, execSync } from 'child_process';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import chalk from 'chalk';
import { highlight } from 'cli-highlight';

// Constants
const DEFAULT_PAUSE_MS = 2000;
const TYPING_DURATION_MS = 2000;
const LINE_DELAY_MS = 30;
const HUMAN_PREFIX = '❯';
const CLAUDE_PREFIX = '⏺';
const DEFAULT_COLS = 100;
const DEFAULT_ROWS = 30;

// Parse CLI arguments
function parseArgs(args) {
  const result = {
    filePath: null,
    pauseMs: DEFAULT_PAUSE_MS,
    record: false,
    cols: DEFAULT_COLS,
    rows: DEFAULT_ROWS,
    output: null,
    toVideo: false,
    keepCast: false,
    isRecordingChild: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg.startsWith('--pause=')) {
      result.pauseMs = parseInt(arg.split('=')[1], 10) || DEFAULT_PAUSE_MS;
    } else if (arg === '--record') {
      result.record = true;
    } else if (arg === '--cols' && args[i + 1]) {
      result.cols = parseInt(args[++i], 10) || DEFAULT_COLS;
    } else if (arg.startsWith('--cols=')) {
      result.cols = parseInt(arg.split('=')[1], 10) || DEFAULT_COLS;
    } else if (arg === '--rows' && args[i + 1]) {
      result.rows = parseInt(args[++i], 10) || DEFAULT_ROWS;
    } else if (arg.startsWith('--rows=')) {
      result.rows = parseInt(arg.split('=')[1], 10) || DEFAULT_ROWS;
    } else if (arg === '--output' || arg === '-o') {
      result.output = args[++i];
    } else if (arg.startsWith('--output=')) {
      result.output = arg.split('=')[1];
    } else if (arg === '--video' || arg === '--mp4' || arg === '--gif') {
      result.toVideo = true;
    } else if (arg === '--keep-cast') {
      result.keepCast = true;
    } else if (arg === '--__recording__') {
      result.isRecordingChild = true;
    } else if (!arg.startsWith('-')) {
      result.filePath = arg;
    }
  }

  return result;
}

// Sleep utility
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Classify a line by its prefix
function classifyLine(line) {
  const trimmed = line.trimStart();
  if (trimmed.startsWith(HUMAN_PREFIX)) {
    return 'human';
  }
  if (trimmed.startsWith(CLAUDE_PREFIX)) {
    return 'claude';
  }
  return 'neutral';
}

// Style a line based on its type
function styleLine(line, type) {
  switch (type) {
    case 'human':
      return chalk.white(line);
    case 'claude':
      return chalk.cyan(line);
    default:
      return chalk.gray(line);
  }
}

// Show typing indicator
async function showTypingIndicator() {
  const frames = ['⏺ Claude is typing.', '⏺ Claude is typing..', '⏺ Claude is typing...'];
  const frameInterval = 400;
  const totalFrames = Math.floor(TYPING_DURATION_MS / frameInterval);

  for (let i = 0; i < totalFrames; i++) {
    const frame = frames[i % frames.length];
    process.stdout.write('\r' + chalk.cyan.dim(frame) + '   ');
    await sleep(frameInterval);
  }
  process.stdout.write('\r' + ' '.repeat(30) + '\r');
}

// Map file extension to highlight.js language name
function fileExtToLanguage(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  const map = {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript',
    py: 'python', rb: 'ruby', rs: 'rust', go: 'go',
    java: 'java', kt: 'kotlin', swift: 'swift',
    c: 'c', cpp: 'cpp', h: 'c', hpp: 'cpp',
    cs: 'csharp', php: 'php', sh: 'bash', bash: 'bash', zsh: 'bash',
    json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini',
    html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less',
    xml: 'xml', svg: 'xml', sql: 'sql', md: 'markdown',
    dockerfile: 'dockerfile', makefile: 'makefile',
    r: 'r', lua: 'lua', perl: 'perl', scala: 'scala',
    ex: 'elixir', exs: 'elixir', erl: 'erlang',
    hs: 'haskell', clj: 'clojure', vim: 'vim',
    graphql: 'graphql', gql: 'graphql', proto: 'protobuf',
  };
  return map[ext] || null;
}

// Detect a numbered code line: leading spaces, then a number, then a space, then content
// Returns { prefix, rest } or null
function extractCodeLineNumber(line) {
  const match = line.match(/^(\s+\d+\s)(.*)$/);
  if (match) {
    return { prefix: match[1], rest: match[2] };
  }
  return null;
}

// Detect a continuation line (no line number, indented, part of a wrapped long line)
// In diff blocks, continuation lines start with a diff marker (+, -, or space).
// In non-diff (Write) blocks, continuation lines have no diff marker.
function extractContinuationLine(line, isDiff) {
  if (isDiff) {
    const match = line.match(/^(\s{8,})([+\- ])(.*)$/);
    if (match) {
      return { prefix: match[1], diffMarker: match[2], code: match[3] };
    }
  } else {
    const match = line.match(/^(\s{8,})(.+)$/);
    if (match) {
      return { prefix: match[1], diffMarker: null, code: match[2] };
    }
  }
  return null;
}

// Flush buffered code block: highlight all code, then reassemble with prefixes
async function flushCodeBlock(buffer, lang) {
  if (buffer.length === 0) return;

  // Join all code content into one string for highlighting
  const codeLines = buffer.map((entry) => entry.code);
  const codeText = codeLines.join('\n');

  let highlightedText;
  try {
    highlightedText = highlight(codeText, { language: lang || undefined, ignoreIllegals: true });
  } catch {
    // If highlighting fails, fall back to unhighlighted
    highlightedText = codeText;
  }

  const highlightedLines = highlightedText.split('\n');

  // Reassemble each line with its prefix and diff marker
  for (let i = 0; i < buffer.length; i++) {
    const entry = buffer[i];
    const highlighted = highlightedLines[i] !== undefined ? highlightedLines[i] : entry.code;

    let diffMarkerStyled = '';
    if (entry.diffMarker === '+') {
      diffMarkerStyled = chalk.green('+');
    } else if (entry.diffMarker === '-') {
      diffMarkerStyled = chalk.red('-');
    } else if (entry.diffMarker !== null) {
      diffMarkerStyled = entry.diffMarker;
    }

    const prefix = chalk.dim(entry.prefix);
    await sleep(LINE_DELAY_MS);
    console.log(prefix + diffMarkerStyled + highlighted);
  }
}

// Main replay function
async function replay(filePath, pauseMs) {
  let content;
  try {
    content = readFileSync(filePath, 'utf-8');
  } catch (err) {
    console.error(chalk.red(`Error: Could not read file "${filePath}"`));
    console.error(chalk.red(err.message));
    process.exit(1);
  }

  const lines = content.split('\n');
  let currentSpeaker = null;
  let inClaudeBlock = false;

  // Code block state
  let codeBlockLang = null;
  let codeBlockLines = []; // { prefix, diffMarker, code }
  let inCodeOutput = false;
  let isDiffBlock = false;
  let pendingFilename = null;

  for (const line of lines) {
    const type = classifyLine(line);

    // Determine if this is a speaker change (human or claude starting)
    const newSpeaker = type === 'human' || type === 'claude' ? type : null;
    const speakerChanged = newSpeaker && newSpeaker !== currentSpeaker;

    // --- Code block detection ---

    // 1. Tool call line: ⏺ Write(filename) or ⏺ Update(filename)
    const toolCallMatch = line.match(/⏺\s+(Write|Update)\((.+?)\)/);
    if (toolCallMatch) {
      // Flush any pending code block
      if (codeBlockLines.length > 0) {
        await flushCodeBlock(codeBlockLines, codeBlockLang);
        codeBlockLines = [];
      }
      inCodeOutput = false;
      pendingFilename = toolCallMatch[2];
      codeBlockLang = fileExtToLanguage(pendingFilename);

      // Pause when speaker changes (except for the first speaker)
      if (speakerChanged && currentSpeaker !== null) {
        await sleep(pauseMs);
      }
      if (type === 'claude' && !inClaudeBlock) {
        await showTypingIndicator();
        inClaudeBlock = true;
      }
      if (newSpeaker) currentSpeaker = newSpeaker;
      if (type === 'human') inClaudeBlock = false;

      await sleep(LINE_DELAY_MS);
      console.log(styleLine(line, type === 'neutral' && currentSpeaker ? currentSpeaker : type));
      continue;
    }

    // 2. Result line: "⎿  Wrote N lines" or "⎿  Added N lines, removed M lines"
    const resultMatch = line.match(/⎿\s+(Wrote \d+ lines?|Added \d+ lines?|No changes)/);
    if (resultMatch && pendingFilename) {
      inCodeOutput = true;
      isDiffBlock = resultMatch[1].startsWith('Added');

      if (speakerChanged && currentSpeaker !== null) {
        await sleep(pauseMs);
      }
      if (type === 'claude' && !inClaudeBlock) {
        await showTypingIndicator();
        inClaudeBlock = true;
      }
      if (newSpeaker) currentSpeaker = newSpeaker;
      if (type === 'human') inClaudeBlock = false;

      await sleep(LINE_DELAY_MS);
      console.log(styleLine(line, type === 'neutral' && currentSpeaker ? currentSpeaker : type));
      continue;
    }

    // 3. Expansion/collapse line: "… +N lines (ctrl+o to expand)" or "     ..."
    if (inCodeOutput && (line.match(/…\s\+\d+ lines/) || line.match(/^\s+\.\.\.$/))) {
      // Flush buffered code before expansion line
      if (codeBlockLines.length > 0) {
        await flushCodeBlock(codeBlockLines, codeBlockLang);
        codeBlockLines = [];
      }
      await sleep(LINE_DELAY_MS);
      console.log(chalk.dim(line));
      continue;
    }

    // 4. Numbered code line
    if (inCodeOutput) {
      const extracted = extractCodeLineNumber(line);
      if (extracted) {
        let { prefix, rest } = extracted;
        let diffMarker = null;

        if (isDiffBlock) {
          // In diff blocks, first char of rest is the diff marker: +, -, or space
          if (rest.length > 0 && (rest[0] === '+' || rest[0] === '-' || rest[0] === ' ')) {
            diffMarker = rest[0];
            rest = rest.slice(1);
          }
        }

        codeBlockLines.push({ prefix, diffMarker, code: rest });
        continue;
      }

      // 5. Continuation line (no line number, part of a wrapped long line)
      const continuation = extractContinuationLine(line, isDiffBlock);
      if (continuation && codeBlockLines.length > 0) {
        // Append to the previous line's code
        codeBlockLines[codeBlockLines.length - 1].code += continuation.code;
        continue;
      }

      // If we're in code output but the line doesn't match any code pattern,
      // the code block has ended
      if (codeBlockLines.length > 0) {
        await flushCodeBlock(codeBlockLines, codeBlockLang);
        codeBlockLines = [];
      }
      inCodeOutput = false;
      pendingFilename = null;
    }

    // --- End code block detection ---

    // Pause when speaker changes (except for the first speaker)
    if (speakerChanged && currentSpeaker !== null) {
      await sleep(pauseMs);
    }

    // Show typing indicator when entering a new Claude block
    if (type === 'claude' && !inClaudeBlock) {
      await showTypingIndicator();
      inClaudeBlock = true;
    }

    // Update current speaker when we see a definitive speaker line
    if (newSpeaker) {
      currentSpeaker = newSpeaker;
    }

    // Reset Claude block tracking when human speaks
    if (type === 'human') {
      inClaudeBlock = false;
    }

    // Print the styled line (continuation lines inherit the current speaker's color)
    const effectiveType = type === 'neutral' && currentSpeaker ? currentSpeaker : type;
    await sleep(LINE_DELAY_MS);
    console.log(styleLine(line, effectiveType));
  }

  // Flush any remaining code block at end of file
  if (codeBlockLines.length > 0) {
    await flushCodeBlock(codeBlockLines, codeBlockLang);
  }
}

// Check if a command exists
function commandExists(cmd) {
  try {
    execSync(`which ${cmd}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Run asciinema recording with the replay as child process
function runRecording(options) {
  return new Promise((resolve, reject) => {
    const __filename = fileURLToPath(import.meta.url);
    const replayCommand = `node "${__filename}" "${options.filePath}" --pause=${options.pauseMs} --__recording__`;

    const asciinemaArgs = [
      'rec',
      options.castFile,
      '--cols', String(options.cols),
      '--rows', String(options.rows),
      '--overwrite',
      '-c', replayCommand,
    ];

    const proc = spawn('asciinema', asciinemaArgs, {
      stdio: 'inherit',
      env: {
        ...process.env,
        FORCE_COLOR: '1',
      },
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`asciinema exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to start asciinema: ${err.message}`));
    });
  });
}

// Convert cast file to GIF using agg
function convertToGif(castFile, gifFile) {
  return new Promise((resolve, reject) => {
    console.log(`Converting to GIF: ${gifFile}...`);

    const proc = spawn('agg', [castFile, gifFile], {
      stdio: 'inherit',
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`agg exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to start agg: ${err.message}`));
    });
  });
}

// Convert GIF to MP4 using ffmpeg
function convertGifToMp4(gifFile, mp4File) {
  return new Promise((resolve, reject) => {
    console.log(`Converting GIF to MP4: ${mp4File}...`);

    const proc = spawn('ffmpeg', [
      '-y',              // Overwrite output file
      '-i', gifFile,     // Input GIF
      '-movflags', 'faststart',  // Optimize for web playback
      '-pix_fmt', 'yuv420p',     // Compatible pixel format
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',  // Ensure even dimensions
      mp4File,
    ], {
      stdio: 'inherit',
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to start ffmpeg: ${err.message}`));
    });
  });
}

// Convert cast file to video (GIF or MP4)
async function convertToVideo(castFile, videoFile) {
  const isMp4 = videoFile.endsWith('.mp4');

  if (isMp4) {
    // For MP4: first create GIF, then convert to MP4
    const tempGifFile = videoFile.replace('.mp4', '.gif');
    await convertToGif(castFile, tempGifFile);
    await convertGifToMp4(tempGifFile, videoFile);
    // Clean up temp GIF
    if (existsSync(tempGifFile)) {
      unlinkSync(tempGifFile);
    }
  } else {
    // For GIF: direct conversion
    await convertToGif(castFile, videoFile);
  }
}

// Print usage
function printUsage() {
  console.log(chalk.yellow('Usage: node replay.js <session.md> [options]'));
  console.log();
  console.log('Options:');
  console.log('  --pause=<ms>     Pause duration between speakers (default: 2000ms)');
  console.log('  --record         Record the session using asciinema');
  console.log('  --cols <n>       Terminal width for recording (default: 100)');
  console.log('  --rows <n>       Terminal height for recording (default: 30)');
  console.log('  --output, -o     Output file path for recording');
  console.log('  --video, --gif   Convert recording to GIF/MP4 (MP4 requires ffmpeg)');
  console.log('  --keep-cast      Keep .cast file when converting to video');
  console.log();
  console.log('Examples:');
  console.log('  node replay.js session.md');
  console.log('  node replay.js session.md --record');
  console.log('  node replay.js session.md --record --cols 120 --rows 40');
  console.log('  node replay.js session.md --record --video -o demo.gif');
  console.log('  node replay.js session.md --record -o demo.mp4');
}

// Entry point
async function main() {
  const args = process.argv.slice(2);
  const options = parseArgs(args);

  if (!options.filePath) {
    printUsage();
    process.exit(1);
  }

  // If this is a recording child process, just run the replay
  if (options.isRecordingChild) {
    console.log(chalk.dim(`Starting replay of ${options.filePath} (pause: ${options.pauseMs}ms)`));
    console.log(chalk.dim('─'.repeat(50)));
    console.log();

    await replay(options.filePath, options.pauseMs);

    console.log();
    console.log(chalk.dim('─'.repeat(50)));
    console.log(chalk.dim('Replay complete.'));
    return;
  }

  // If recording is requested, set up and run asciinema
  if (options.record) {
    if (!commandExists('asciinema')) {
      console.error(chalk.red('Error: asciinema is not installed.'));
      console.error(chalk.red('Install it from: https://asciinema.org/'));
      process.exit(1);
    }

    if (options.toVideo && !commandExists('agg')) {
      console.error(chalk.red('Error: agg is not installed (required for video conversion).'));
      console.error(chalk.red('Install it from: https://github.com/asciinema/agg'));
      process.exit(1);
    }

    // Check for ffmpeg if MP4 output is requested
    const wantsMp4 = options.output && options.output.endsWith('.mp4');
    if (wantsMp4 && !commandExists('ffmpeg')) {
      console.error(chalk.red('Error: ffmpeg is not installed (required for MP4 conversion).'));
      console.error(chalk.red('Install it from: https://ffmpeg.org/ or via your package manager.'));
      process.exit(1);
    }

    // Determine output file names
    const sessionBasename = basename(options.filePath, '.md');
    let castFile, videoFile;

    if (options.output) {
      if (options.output.endsWith('.gif') || options.output.endsWith('.mp4')) {
        options.toVideo = true;
        videoFile = options.output;
        castFile = options.output.replace(/\.(gif|mp4)$/, '.cast');
      } else if (options.output.endsWith('.cast')) {
        castFile = options.output;
        videoFile = options.output.replace('.cast', '.gif');
      } else {
        castFile = options.output + '.cast';
        videoFile = options.output + '.gif';
      }
    } else {
      castFile = sessionBasename + '.cast';
      videoFile = sessionBasename + '.gif';
    }

    options.castFile = castFile;
    options.videoFile = videoFile;

    console.log(chalk.dim(`Recording terminal session (${options.cols}x${options.rows})...`));
    console.log();

    try {
      await runRecording(options);
      console.log();
      console.log(chalk.green(`Cast file saved: ${castFile}`));

      if (options.toVideo) {
        await convertToVideo(castFile, videoFile);
        console.log(chalk.green(`Video saved: ${videoFile}`));

        if (!options.keepCast && existsSync(castFile)) {
          unlinkSync(castFile);
        }
      }

      console.log();
      console.log(chalk.green('Recording complete!'));
    } catch (err) {
      console.error(chalk.red(`Error: ${err.message}`));
      process.exit(1);
    }
    return;
  }

  // Normal replay mode (no recording)
  console.log(chalk.dim(`Starting replay of ${options.filePath} (pause: ${options.pauseMs}ms)`));
  console.log(chalk.dim('─'.repeat(50)));
  console.log();

  await replay(options.filePath, options.pauseMs);

  console.log();
  console.log(chalk.dim('─'.repeat(50)));
  console.log(chalk.dim('Replay complete.'));
}

main();
