// Editor IP addresses are never stored, only keyed hashes of them (see
// "Accounts" in docs/design-spec.md).
import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'

export interface IpHashes { ipHash: Buffer, prefixHash: Buffer }

/** The client's IP, trusting only the given number of proxies' X-Forwarded-For entries. */
export function clientIp (request: Request, socketAddress: string, trustedHops: number): string {
  if (trustedHops > 0) {
    const xff = (request.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    const candidate = xff[xff.length - trustedHops]
    if (candidate !== undefined && isIP(candidate) !== 0) return candidate
  }
  return socketAddress
}

/** The /24 (IPv4) or /64 (IPv6) network an address belongs to, as a string. */
export function networkPrefix (ip: string): string {
  const mapped = mappedIPv4(ip)
  if (mapped !== undefined) ip = mapped
  if (isIP(ip) === 4) return ip.split('.').slice(0, 3).join('.') + '.0/24'
  if (isIP(ip) === 6) return expandIPv6(ip).slice(0, 4).join(':') + '::/64'
  return ip
}

/** The IPv4 address inside an IPv4-mapped IPv6 address, such as ::ffff:203.0.113.7. */
function mappedIPv4 (ip: string): string | undefined {
  return /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]
}

function expandIPv6 (ip: string): string[] {
  const [head, tail] = ip.split('::') as [string, string?]
  const h = head !== '' ? head.split(':') : []
  const t = tail !== undefined && tail !== '' ? tail.split(':') : []
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t]
  return groups.map((g) => g.toLowerCase().padStart(4, '0'))
}

export function hashIp (ip: string, key: string): IpHashes {
  const norm = mappedIPv4(ip) ?? (isIP(ip) === 6 ? expandIPv6(ip).join(':') : ip)
  const h = (s: string): Buffer => createHmac('sha256', key).update(s).digest()
  return { ipHash: h(`ip:${norm}`), prefixHash: h(`net:${networkPrefix(norm)}`) }
}
