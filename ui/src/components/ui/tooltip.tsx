"use client"

import * as React from "react"
import { Kbd } from "@/components/atoms/Kbd"
import { cn } from "@/lib/utils"
import { Tooltip as TooltipPrimitive } from "radix-ui"
import { portalContainer } from "@/lib/frame"

/**
 * Tooltips are labels, not surfaces: they close as soon as the pointer leaves the
 * trigger, rather than staying open while it travels towards them, so one never
 * covers the control next door. Tooltips with details to copy opt out: `<Tooltip hoverable>`.
 */
function TooltipProvider({
  delayDuration = 0,
  disableHoverableContent = true,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      disableHoverableContent={disableHoverableContent}
      {...props}
    />
  )
}

const HoverableContext = React.createContext(false)
/**
 * Where tooltips inside a hover card render: inside it, not beside, so moving
 * onto one the pointer hasn't left the card, which closes once it is anywhere
 * else. (A tooltip can't hold another: Radix closes one as the next opens.)
 */
const TooltipContainerContext = React.createContext<HTMLElement | null>(null)

/**
 * `hoverable` is for tooltips that carry details to act on, like an exact value
 * to select or copy: they stay open while the pointer moves onto them.
 */
function Tooltip({
  hoverable = false,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root> & { hoverable?: boolean }) {
  return (
    <HoverableContext.Provider value={hoverable}>
      <TooltipPrimitive.Root data-slot="tooltip" {...(hoverable ? { disableHoverableContent: false } : {})} {...props} />
    </HoverableContext.Provider>
  )
}

/**
 * A trigger that also opens a popup (a menu, a picker) gets the focus back as
 * the popup closes, wherever the pointer is: that focus never opens its
 * tooltip (`refocusFromPopup`). Any other still does: Tab onto it.
 */
function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      onFocus={(e) => {
        onFocus?.(e)
        // Radix opens the tooltip on focus unless the event was prevented.
        if (refocusFromPopup(e)) e.preventDefault()
      }}
      {...props}
    />
  )
}

/**
 * Whether the focus is a popup handing it back to its trigger: the trigger
 * opens one (`aria-haspopup`), and the focus comes from nowhere (what had it
 * left the page with the popup, or the popup never had it: opened by a key)
 * or from inside the popup still on its way out.
 */
function refocusFromPopup(e: React.FocusEvent<HTMLElement>): boolean {
  const el = e.currentTarget
  if (!el.hasAttribute("aria-haspopup")) return false
  const from = e.relatedTarget
  if (!(from instanceof Node) || !from.isConnected) return true
  const popup = el.getAttribute("aria-controls")
  return !!popup && !!el.ownerDocument.getElementById(popup)?.contains(from)
}

/**
 * `shortcut` names the key that does the same thing as the control, shown as a
 * key cap after the label: "Edit in Studio [E]", never "Edit in Studio (E)".
 *
 * A hoverable tooltip opens to the right: its values sit in table rows, and
 * above or below it would cover the next row while moving up and down.
 */
function TooltipContent({
  className,
  sideOffset,
  side,
  children,
  shortcut,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & { shortcut?: string }) {
  const hoverable = React.useContext(HoverableContext)
  const container = React.useContext(TooltipContainerContext)
  return (
    <TooltipPrimitive.Portal container={container ?? portalContainer()}>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        side={side ?? (hoverable ? "right" : undefined)}
        sideOffset={sideOffset ?? (hoverable ? 4 : 0)}
        className={cn(
          "pointer-events-none z-50 inline-flex w-fit max-w-xs origin-(--radix-tooltip-content-transform-origin) items-center gap-1.5 rounded-md border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md has-data-[slot=kbd]:pr-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          hoverable && "pointer-events-auto select-text",
          className
        )}
        {...props}
      >
        {children}
        {shortcut && <Kbd className="bg-muted">{shortcut}</Kbd>}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] border-r border-b bg-popover fill-popover" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContainerContext, TooltipContent, TooltipProvider, TooltipTrigger }
