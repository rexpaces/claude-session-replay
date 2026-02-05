# Claude Session Replay

A CLI tool that replays development sessions in the terminal with Claude-inspired styling. Perfect for demos, screen recordings, and showcasing coding workflows.

## Demo

![Claude Session Replay Demo](claude-session-sample.gif)

## Installation

```bash
npm install
```

### Optional Dependencies

For recording capabilities:
- [asciinema](https://asciinema.org/) - Terminal session recorder
- [agg](https://github.com/asciinema/agg) - Convert recordings to GIF

## Usage

```bash
node replay.js <session.md> [options]
```

### Options

| Option | Description |
|--------|-------------|
| `--pause=<ms>` | Pause duration between speakers (default: 2000ms) |
| `--record` | Record the session using asciinema |
| `--cols <n>` | Terminal width for recording (default: 100) |
| `--rows <n>` | Terminal height for recording (default: 30) |
| `--output, -o` | Output file path for recording |
| `--video, --mp4, --gif` | Convert recording to GIF or MP4 using agg |
| `--keep-cast` | Keep .cast file when converting to video |

### Examples

Basic replay:
```bash
node replay.js session.md
```

Replay with faster pacing:
```bash
node replay.js session.md --pause=1000
```

Record to asciinema cast file:
```bash
node replay.js session.md --record
```

Record with custom terminal size:
```bash
node replay.js session.md --record --cols 120 --rows 40
```

Record and convert to GIF:
```bash
node replay.js session.md --record --video -o demo.gif
```

