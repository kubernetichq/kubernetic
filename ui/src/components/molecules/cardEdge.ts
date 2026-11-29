import { createContext, useContext } from "react"

/**
 * Set by a card whose table runs to its edges (`WidgetFrame`'s `flush`): the
 * table pads its own toolbar and outer cells to line up with the card's
 * title, draws a line where it starts, and rounds its bottom to the card's.
 * `above` says the card has a title or actions over it. Null elsewhere: a
 * table on its own keeps its border.
 */
export const CardEdgeContext = createContext<{ above: boolean } | null>(null)

export const useCardEdge = () => useContext(CardEdgeContext)
