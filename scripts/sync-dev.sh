#!/bin/sh
# mod の作業フォルダを、セッション専用の dev-mods のコピーに写す。
# plugin-authoring スキルでホットリロードを有効にしたセッションは、~/.claude/dev-mods/<セッション ID>/<mod>/ のコピーを読む。
# そのコピーがあるセッションでは、作業フォルダを直しても写すまで反映されない（CLAUDE_CODE_PLUGIN_DIRS の読み直しとは別の経路）。
#
# 使い方: scripts/sync-dev.sh <mod> <セッション ID>
set -eu
cd "$(dirname "$0")/.."
mod=$1
dest="$HOME/.claude/dev-mods/$2/$mod/"
[ -d "$dest" ] || { echo "コピーが無い: ${dest}（このセッションは作業フォルダを直接読んでいる）" >&2; exit 1; }
# 型定義と tsconfig はエンジンが置くもの（.gitignore と同じ）なので、写さず消さない
rsync -a --delete --exclude '.claude-plugin/types' --exclude 'tsconfig.json' "$mod/" "$dest"
echo "synced $mod -> $dest"
