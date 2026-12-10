import { useRef } from 'react'
import {
   type CalendarOptions,
   useCalendarController,
} from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/react/daygrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import listPlugin from '@fullcalendar/react/list'
import multiMonthPlugin from '@fullcalendar/react/multimonth'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import { EventCalendarToolbar } from '@/components/event-calendar-toolbar'
import { EventCalendarViews } from '@/components/ui/event-calendar-views'
import { EventCalendarCloseIcon } from '@/components/event-calendar-icons'
import { useSwipe, type Swipe } from '@/hooks/useSwipe'
import { cn } from '@/lib/utils'

const plugins = [
   dayGridPlugin,
   timeGridPlugin,
   listPlugin,
   interactionPlugin,
   multiMonthPlugin,
   
]
const defaultAvailableViews = [
   'dayGridMonth',
   'timeGridWeek',
   'timeGridDay',
   'listWeek',
   'multiMonthYear',
]
const navLinkDayClick = 'timeGridDay'
const navLinkWeekClick = 'timeGridWeek'

export interface EventCalendarProps extends Omit<
   CalendarOptions,
   'class' | 'className' | 'headerToolbar' | 'footerToolbar'
> {
   className?: string
   availableViews?: string[]
   addButton?: {
      isPrimary?: boolean
      text?: string
      hint?: string
      click?: (ev: MouseEvent) => void
   }
}

export function EventCalendar({
   availableViews = defaultAvailableViews,
   addButton,
   direction,
   className,
   height,
   contentHeight,
   plugins: userPlugins = [],
   ...restOptions
}: EventCalendarProps) {
   const controller = useCalendarController()
   const viewsRef = useRef<HTMLDivElement>(null)
   const rtl = direction === 'rtl'

   // Phones: swipe sideways to page, like the arrow buttons; the new page slides in from that side.
   const swipe = useSwipe(
      viewsRef,
      (swipe: Swipe) => {
         const buttons = controller.getButtonState()
         if (buttons[swipe].isDisabled) return
         if (swipe === 'next') controller.next()
         else controller.prev()
         const el = viewsRef.current
         if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
         const offset = (swipe === 'next') !== rtl ? 32 : -32
         el.animate(
            [
               { transform: `translateX(${offset}px)`, opacity: 0.4 },
               { transform: 'none', opacity: 1 },
            ],
            { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
         )
      },
      rtl,
   )

   const isHeightAuto = height === 'auto' || contentHeight === 'auto'
   const hasBorderX = !(restOptions.borderlessX ?? restOptions.borderless)
   const hasBorderTop = !(restOptions.borderlessTop ?? restOptions.borderless)
   const hasBorderBottom = !(
      restOptions.borderlessBottom ?? restOptions.borderless
   )

   return (
      <div
         className={cn(
            className,
            'flex flex-col bg-background',
            hasBorderX && 'border-x',
            hasBorderTop && 'border-t',
            hasBorderBottom && 'border-b',
            hasBorderTop && hasBorderX && !isHeightAuto && 'rounded-t-md',
            hasBorderBottom && hasBorderX && !isHeightAuto && 'rounded-b-md',
            !isHeightAuto && 'overflow-hidden',
         )}
         style={{ height }}
         dir={direction === 'rtl' ? 'rtl' : undefined}
      >
         <EventCalendarToolbar
            className='border-b p-4 bg-sidebar text-sidebar-foreground'
            controller={controller}
            availableViews={availableViews}
            addButton={addButton}
         />
         {/* clip: the slide-in never causes sideways scrolling (unlike hidden, keeps sticky headers working) */}
         <div ref={viewsRef} className='grow min-h-0 overflow-x-clip'>
            <EventCalendarViews
               controller={controller}
               height={
                  isHeightAuto
                     ? 'auto'
                     : height !== undefined
                       ? '100%'
                       : contentHeight
               }
               initialView={availableViews[0]}
               navLinkDayClick={navLinkDayClick}
               navLinkWeekClick={navLinkWeekClick}
               plugins={[...plugins, ...userPlugins]}
               popoverCloseContent={() => <EventCalendarCloseIcon />}
               {...restOptions}
               // A selected entry drags or resizes at once on touch (no long press), so a quick
               // flick could move it and page the view together: a touch that moves an entry
               // isn't a swipe.
               eventDragStart={(info) => {
                  swipe.cancel()
                  restOptions.eventDragStart?.(info)
               }}
               eventResizeStart={(info) => {
                  swipe.cancel()
                  restOptions.eventResizeStart?.(info)
               }}
            />
         </div>
      </div>
   )
}
