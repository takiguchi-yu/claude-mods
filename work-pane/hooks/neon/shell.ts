// Bash のコマンドの用途（R237・T1）: 文字列だけを見て、テスト・インストール・commit・push が入っているかを決める。

export type Use = 'test' | 'build' | 'commit' | 'push'

/** テストを実行するコマンドと、検査のコマンドの名前。どの位置にあっても数える */
const CHECKERS: ReadonlySet<string> = new Set([
  'pytest', 'jest', 'vitest', 'mocha', 'rspec', 'phpunit', 'unittest', 'tox', 'nextest',
  'tsc', 'vue-tsc', 'eslint', 'stylelint', 'biome', 'ruff', 'mypy', 'pyright', 'shellcheck', 'golangci-lint', 'clippy',
])
/** `npm run lint`・`cargo check`・`npm run test:unit` のように、2 語目以降に来る検査の言葉 */
const CHECK_WORD = /^(?:--test|(?:test|lint|check|typecheck|type-check)(?::.*)?)$/
/** 検査をまとめたスクリプト（`scripts/check.sh`） */
const CHECK_SCRIPT = /^(?:run-)?(?:tests?|check|lint)\.(?:sh|mjs|js|ts|py)$/
const MANAGERS: ReadonlySet<string> = new Set(['npm', 'pnpm', 'yarn', 'bun', 'brew', 'pip', 'pip3', 'uv', 'poetry', 'cargo', 'go', 'gem', 'bundle', 'composer', 'apt', 'apt-get', 'mise'])
const INSTALL_WORDS: ReadonlySet<string> = new Set(['install', 'i', 'ci', 'add', 'sync'])
/** 道具を外す・入れ替えるだけの言葉。名前に vitest があってもテストではない */
const REMOVE_WORDS: ReadonlySet<string> = new Set(['uninstall', 'remove', 'upgrade'])
/** 文字列・ファイルを扱うだけのコマンド。引数に test や build があっても数えない */
const TEXT_COMMANDS: ReadonlySet<string> = new Set(['grep', 'rg', 'echo', 'printf', 'cat', 'ls', 'find', 'sed', 'awk', 'head', 'tail', 'wc', 'mkdir', 'rmdir', 'cd', 'pushd', 'rm', 'mv', 'cp', 'touch', 'ln', 'which', 'gh'])
/** 1 語目の前に置ける言葉。飛ばした次の語を 1 語目とみなす */
const PREFIXES: ReadonlySet<string> = new Set(['if', 'elif', 'while', 'until', '!', 'then', 'do', 'else', 'time', 'command', 'env', 'rtk'])
const ASSIGNMENT = /^[A-Za-z_]\w*=/
/** 次の語を値に取る git のオプション */
const GIT_VALUED: ReadonlySet<string> = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])

/** heredoc の本文。始まりの行の残りは残す。ヒアストリング `<<<` は除かない */
const HEREDOC = /(?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g
/** 引用符で囲まれた中身。引用符の外の `\x` は先に読み飛ばす */
const QUOTED = /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g

const nameOf = (word: string): string => word.split('/').pop()!.split('@')[0]!

function gitUse(args: readonly string[]): Use | null {
  let i = 0
  while (i < args.length && args[i]!.startsWith('-')) i += GIT_VALUED.has(args[i]!) ? 2 : 1
  const sub = args[i]
  return (sub === 'commit' || sub === 'push') && !args.includes('--dry-run') ? sub : null
}

function useOf(segment: string): Use | null {
  const words = segment.trim().split(/\s+/).filter(w => w !== '')
  while (words.length > 0 && (PREFIXES.has(words[0]!) || ASSIGNMENT.test(words[0]!))) words.shift()
  const [first, ...rest] = words
  if (first === undefined || TEXT_COMMANDS.has(first)) return null
  if (nameOf(first) === 'git') return gitUse(rest)
  if (rest.some(w => REMOVE_WORDS.has(w))) return null
  if (words.some(w => MANAGERS.has(w)) && rest.some(w => INSTALL_WORDS.has(w))) return 'build'
  if (words.some(w => CHECKERS.has(nameOf(w)) || CHECK_SCRIPT.test(nameOf(w))) || rest.some(w => CHECK_WORD.test(w))) return 'test'
  return first === 'make' || rest.some(w => /^build(?::.*)?$/.test(w)) ? 'build' : null
}

/** コマンドに入っている用途（R237）。どれも無ければ空 */
export function usesOf(command: string): ReadonlySet<Use> {
  const bare = command.replace(HEREDOC, '$3').replace(QUOTED, m => (m.startsWith('\\') ? m : '""'))
  return new Set(bare.split(/&&|\|\||[;|&()\n]/).map(useOf).filter(u => u !== null))
}
