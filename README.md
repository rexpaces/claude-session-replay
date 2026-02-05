# Claude Session Replay

A CLI tool that replays development sessions in the terminal with Claude-inspired styling. Perfect for demos, screen recordings, and showcasing coding workflows.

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

## Session File Format

Session files are Markdown files with messages identified by line prefixes:

- **Human messages** start with `❯`
- **Claude messages** start with `⏺`

### Example Session

```markdown
❯ Can you refactor this function to be cleaner?

```js
function add(x,y){return x+y}
```

⏺ Sure! Here's a cleaner version with better formatting:

⏺ ```js
⏺ function add(x, y) {
⏺   return x + y;
⏺ }
⏺ ```

⏺ I added:
⏺ - Proper spacing around parameters
⏺ - Consistent indentation

❯ Perfect, thanks!

⏺ You're welcome! Let me know if you need anything else.
```

## Features

- **Styled output**: Human messages in white, Claude messages in cyan
- **Typing indicator**: Shows "Claude is typing..." animation before Claude responds
- **Configurable pacing**: Adjust pause duration between speaker turns
- **Recording support**: Capture replays as asciinema recordings or GIFs

## License

MIT
