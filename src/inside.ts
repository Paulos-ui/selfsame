/** What runs inside a machine: which program listens on which port. Needs only a shell and readlink. */

export interface Listener {
  readonly port: number;
  readonly program: string;
  readonly pid: number;
}

export const listenersScript = `
cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | while read -r a local b state c d e f g inode rest; do
  [ "$state" = 0A ] && echo "listen $local $inode"
done
for p in /proc/[0-9]*; do
  for f in "$p"/fd/*; do
    l=$(readlink "$f" 2>/dev/null) || continue
    case $l in socket:*) name=$(readlink "$p/exe" 2>/dev/null) || read -r name < "$p/comm"; echo "holds $l \${p#/proc/} \${name##*/}";; esac
  done
done
exit 0`;

export function readListeners(output: string): Listener[] {
  const holders = new Map<string, { pid: number; program: string }>();
  const ports = new Map<number, string>();
  for (const line of output.split("\n")) {
    const holds = /^holds socket:\[(\d+)\] (\d+) (.+)$/.exec(line);
    const listens = /^listen [0-9A-F]+:([0-9A-F]{4}) (\d+)$/.exec(line);
    if (holds) {
      const [inode, pid] = [holds[1]!, Number(holds[2])];
      // A server and its workers hold the same socket. The oldest of them names it.
      if (pid < (holders.get(inode)?.pid ?? Infinity)) holders.set(inode, { pid, program: holds[3]! });
    } else if (listens) {
      const port = parseInt(listens[1]!, 16);
      if (!ports.has(port)) ports.set(port, listens[2]!);
    }
  }
  return [...ports]
    .map(([port, inode]) => ({ port, ...(holders.get(inode) ?? { pid: 0, program: "unknown program" }) }))
    .sort((a, b) => a.port - b.port);
}

/**
 * Files that name the machine. A program makes them once, at its first start, so every clone of a point has the same
 * ones. virtax renews the kernel's randomness, the addresses and the host name in a clone, but not these. Only a hash
 * of each leaves the twin.
 */
export const identityScript = `
for f in /etc/machine-id /var/lib/dbus/machine-id /etc/ssh/ssh_host_*_key; do
  [ -s "$f" ] || continue
  case $(cat "$f" 2>/dev/null) in uninitialized) continue;; esac
  h=$( (sha256sum < "$f" || cksum < "$f") 2>/dev/null | cut -d' ' -f1)
  [ -n "$h" ] && echo "$f $h"
done
exit 0`;

export function readIdentity(output: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of output.split("\n")) {
    const match = /^(\/\S+) (\S+)$/.exec(line.trim());
    if (match) found.set(match[1]!, match[2]!);
  }
  return found;
}
