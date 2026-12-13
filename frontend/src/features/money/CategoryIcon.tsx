import { Bus, CircleEllipsis, KeyRound, ShieldCheck, ShoppingCart, SprayCan, Ticket, Wifi, Zap, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MoneyCategory } from './format'

const ICONS: Record<MoneyCategory, LucideIcon> = {
   groceries: ShoppingCart,
   household: SprayCan,
   rent: KeyRound,
   utilities: Zap,
   internet: Wifi,
   insurance: ShieldCheck,
   leisure: Ticket,
   transport: Bus,
   other: CircleEllipsis,
}

/** The category's icon; decorative, the category's name is always written next to it. */
export function CategoryIcon({ category, className }: { category: MoneyCategory; className?: string }) {
   // An app version older than the server may meet a category it doesn't know yet.
   const Icon = ICONS[category] ?? CircleEllipsis
   return <Icon className={cn('size-4 shrink-0 text-muted-foreground', className)} aria-hidden />
}
