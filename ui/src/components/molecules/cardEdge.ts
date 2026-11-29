import { createContext, useContext } from "react"

/**
 * Where a table runs to the edges of what holds it, with only a line where it
 * starts and no border of its own. In a card (`WidgetFrame`'s `flush`, the
 * Conditions card, a chart's table) it pads its own toolbar and outer cells to
 * line up with the card's title and rounds its bottom to the card's; `above`
 * says the card has a title or actions over it. On a screen that is one table
 * (`page`: a type's list, a Page's table full screen) it reaches past the
 * page's padding to the sides and bottom of the page's card. Null elsewhere: a
 * table on its own keeps its border, so whatever holds one but isn't its edge
 * (another card, the details panel, which a portal puts under a list) sets it
 * back to null.
 */
export interface CardEdge {
  above: boolean
  page?: boolean
}

export const CardEdgeContext = createContext<CardEdge | null>(null)

export const useCardEdge = () => useContext(CardEdgeContext)

// Constant, so the tables under them don't render again.
export const CARD_TITLED: CardEdge = { above: true }
export const CARD_ALONE: CardEdge = { above: false }
export const PAGE_EDGE: CardEdge = { above: true, page: true }

/** Inside a card's 1px border, its corners. */
export const CARD_INNER_BOTTOM = "rounded-b-[calc(var(--radius-xl)-1px)]"
export const CARD_INNER_TOP = "rounded-t-[calc(var(--radius-xl)-1px)]"
