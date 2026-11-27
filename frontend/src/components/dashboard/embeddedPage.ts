import { createContext, useContext } from 'react'

// True inside a tab of a tabbed hub page (Customer requests, Performance, Sites,
// Settings). The page placed there is unchanged and still renders its own
// DashboardPageHeader; in a tab that header drops its big title (the hub owns
// the title and the tab names the section) and keeps its sentence, its actions
// and any back link.
export const EmbeddedPageContext = createContext(false)

export function useEmbeddedPage(): boolean {
  return useContext(EmbeddedPageContext)
}
