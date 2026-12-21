import { Check, ChevronsUpDown, Info, Keyboard, LogOut, MessagesSquare, Moon, Palette, Sparkles, Sun, UserRound } from "lucide-react"
import { useEffect, useState } from "react"
import { api, canSignOut } from "@/api/client"
import { useWhoami } from "@/api/hooks"
import { APP_VERSION } from "@/api/idp"
import { useSession } from "@/app/session"
import { useThemeState } from "@/app/theme"
import { ThemeSwatch } from "@/components/atoms/ThemeSwatch"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { SHORTCUTS_KEY } from "./ShortcutsDialog"
import { UpdateMenuItem } from "./UpdateNotice"
import { rememberDark } from "@/lib/colorMode"
import { DISCORD_URL } from "@/lib/community"
import { macWindow, openInBrowser } from "@/lib/desktopWindow"
import { themeRoot } from "@/lib/frame"

const initials = (name: string) => name.split(" ").map((p) => p[0]).join("").slice(0, 2)

function useTheme() {
  const [dark, setDark] = useState(() => themeRoot().classList.contains("dark"))
  useEffect(() => {
    themeRoot().classList.toggle("dark", dark)
  }, [dark])
  // Only a pick is remembered, never what a story or the page the app is mounted on started with.
  const pick = (dark: boolean) => {
    setDark(dark)
    rememberDark(dark)
  }
  return [dark, pick] as const
}

/**
 * The signed-in user, their effective policies, (in demo mode) a persona
 * switcher, the keyboard shortcuts (`onShortcuts`), the community's Discord
 * (in the macOS app, its Help menu has it instead), About Kubernetic, with
 * its open-source licenses (`onAbout`), and what's new in the version
 * running (`onWhatsNew`).
 */
export function UserMenu({ onShortcuts, onAbout, onWhatsNew }: { onShortcuts?: () => void; onAbout?: () => void; onWhatsNew?: () => void }) {
  const me = useWhoami().data
  const { personas, switchUser } = useSession()
  const [dark, setDark] = useTheme()
  const { themes, active, select } = useThemeState()
  const user = me?.user
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
          <Avatar className="size-8 rounded-lg">
            <AvatarFallback className="rounded-lg text-xs">{user ? initials(user.displayName) : <UserRound className="size-4" />}</AvatarFallback>
          </Avatar>
          <div className="grid flex-1 text-left text-sm leading-tight">
            <span className="truncate font-medium">{user?.displayName ?? "…"}</span>
            <span className="truncate text-xs text-muted-foreground">{me?.access.policies.join(", ") || user?.email}</span>
          </div>
          <ChevronsUpDown className="ml-auto size-4" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-72">
        <DropdownMenuLabel className="flex flex-col gap-1 font-normal">
          <span className="text-sm font-medium">{user?.email}</span>
          <span className="text-xs text-muted-foreground">Groups: {user?.groups.join(", ")}</span>
          <span className="text-xs text-muted-foreground">Policies: {me?.access.policies.join(", ") || "none"}</span>
          {APP_VERSION && <span className="text-xs text-muted-foreground">Kubernetic {APP_VERSION}</span>}
        </DropdownMenuLabel>
        {personas && switchUser && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">View as (demo)</DropdownMenuLabel>
            {personas.map((p) => (
              <DropdownMenuItem key={p.username} onSelect={() => switchUser(p.username)}>
                <Avatar className="size-6 rounded-md">
                  <AvatarFallback className="rounded-md text-[10px]">{initials(p.displayName)}</AvatarFallback>
                </Avatar>
                <div className="flex flex-col">
                  <span className="text-sm">{p.displayName}</span>
                  <span className="text-xs text-muted-foreground">{p.groups[0]}</span>
                </div>
                {p.username === user?.username && <Check className="ml-auto" />}
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        {themes.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Palette /> Theme
              <span className="ml-auto text-xs text-muted-foreground">{active?.spec.displayName}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-56">
              <DropdownMenuRadioGroup value={active?.metadata.name} onValueChange={select}>
                {themes.map((t) => (
                  <DropdownMenuRadioItem key={t.metadata.name} value={t.metadata.name} onSelect={(e) => e.preventDefault()}>
                    <ThemeSwatch spec={t.spec} />
                    <span className="truncate">{t.spec.displayName}</span>
                    {t.spec.default && <span className="ml-auto text-xs text-muted-foreground">default</span>}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuItem onSelect={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />} {dark ? "Light" : "Dark"} theme
        </DropdownMenuItem>
        {onShortcuts && (
          <DropdownMenuItem onSelect={onShortcuts}>
            <Keyboard /> Keyboard shortcuts <DropdownMenuShortcut>{SHORTCUTS_KEY}</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        {!macWindow() && (
          <DropdownMenuItem onSelect={() => openInBrowser(DISCORD_URL)}>
            <MessagesSquare /> Join the Discord
          </DropdownMenuItem>
        )}
        {onWhatsNew && (
          <DropdownMenuItem onSelect={onWhatsNew}>
            <Sparkles /> <span className="shrink-0 whitespace-nowrap">What's new</span>
            {/* A build from source names its commit (`v5.1.0-52-g05b20d57-dirty`): cut short, all of it on hover. */}
            {APP_VERSION && <TruncatedText text={APP_VERSION} className="ml-auto min-w-0 font-mono text-xs text-muted-foreground" />}
          </DropdownMenuItem>
        )}
        {onAbout && (
          <DropdownMenuItem onSelect={onAbout}>
            <Info /> About Kubernetic
          </DropdownMenuItem>
        )}
        <UpdateMenuItem />
        {canSignOut() && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void api.signOut?.().then(() => window.location.assign("/"))}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
