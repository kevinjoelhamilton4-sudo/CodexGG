#!/bin/bash
set -euo pipefail

clear
echo "Video Metronome Editor FFmpeg setup"
echo "==================================="
echo

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This setup helper is for macOS only."
  read -n 1 -s -r -p "Press any key to close..."
  exit 1
fi

load_brew_shellenv() {
  if [[ -x /opt/homebrew/bin/brew ]]; then
    eval "$(/opt/homebrew/bin/brew shellenv)"
  elif [[ -x /usr/local/bin/brew ]]; then
    eval "$(/usr/local/bin/brew shellenv)"
  fi
}

load_brew_shellenv

if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  TOOL_DIR="$(dirname "$(command -v ffmpeg)")"
  echo "FFmpeg is already installed."
else
  if ! command -v brew >/dev/null 2>&1; then
    echo "Homebrew is not installed. Homebrew is the simplest way to install FFmpeg on macOS."
    echo "Official Homebrew site: https://brew.sh"
    echo
    read -r -p "Install Homebrew now? This uses the official installer from brew.sh. [y/N] " answer
    case "$answer" in
      [yY]|[yY][eE][sS])
        /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
        load_brew_shellenv
        ;;
      *)
        echo
        echo "Stopping. Install Homebrew from https://brew.sh, then run this helper again."
        read -n 1 -s -r -p "Press any key to close..."
        exit 1
        ;;
    esac
  fi

  echo
  echo "Installing FFmpeg..."
  brew install ffmpeg

  if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
    echo
    echo "FFmpeg install finished, but ffmpeg or ffprobe was not found on PATH."
    echo "Try selecting one of these folders in Video Metronome Editor:"
    echo "/opt/homebrew/bin"
    echo "/usr/local/bin"
    read -n 1 -s -r -p "Press any key to close..."
    exit 1
  fi

  TOOL_DIR="$(dirname "$(command -v ffmpeg)")"
fi

echo
echo "FFmpeg folder:"
echo "$TOOL_DIR"
echo
echo "Next step:"
echo "1. Open Video Metronome Editor."
echo "2. If it asks for FFmpeg, click Select FFmpeg."
echo "3. Choose this folder:"
echo "$TOOL_DIR"
echo "4. Export a short test video."
echo

if command -v open >/dev/null 2>&1; then
  read -r -p "Open the FFmpeg folder in Finder now? [Y/n] " open_answer
  case "$open_answer" in
    [nN]|[nN][oO]) ;;
    *) open "$TOOL_DIR" ;;
  esac
fi

echo
read -n 1 -s -r -p "Press any key to close..."
