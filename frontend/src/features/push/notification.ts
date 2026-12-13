// Reading a push in the service worker (src/sw.ts). Pure, so it's tested without a worker.

/** What the server sends (backend/src/push/pushSender.ts `PushMessage`). */
export type PushMessage = { title: string; body: string; url: string; tag: string; renotify: boolean }

/** What the worker sees of `PushEvent.data`. */
type PushData = { json(): unknown; text(): string }

/**
 * Only pages of this app; anything else opens the start page. Resolved like the browser would
 * (URL parsing drops tabs and line breaks, so "/\t/evil.example" would leave the app).
 */
export function appPath(url: unknown, origin: string): string {
   if (typeof url !== 'string') return '/'
   try {
      const resolved = new URL(url, origin)
      return resolved.origin === origin ? resolved.pathname + resolved.search + resolved.hash : '/'
   } catch {
      return '/'
   }
}

const text = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value : fallback)

/** Every push must show something: missing or broken parts fall back to a plain "Hearth". */
export function readPushMessage(data: PushData | null, origin: string): PushMessage {
   let raw: unknown = null
   try {
      raw = data?.json() ?? null
   } catch {
      raw = { body: data?.text() }
   }
   const m = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
   return { title: text(m.title, 'Hearth'), body: text(m.body, ''), url: appPath(m.url, origin), tag: text(m.tag, 'hearth'), renotify: m.renotify === true }
}
