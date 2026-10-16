import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"
import { useDarkMode } from "@/hooks/use-dark-mode"

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useDarkMode() ? "dark" : "light"

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
        ),
        info: (
          <InfoIcon className="size-4 text-sky-600 dark:text-sky-400" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4 text-amber-500 dark:text-amber-400" />
        ),
        error: (
          <OctagonXIcon className="size-4 text-destructive" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
          // An action is an outline button of the toast's own colours, as the
          // app's are, in light mode and in dark: not sonner's inverted one.
          actionButton: "border! border-border! bg-transparent! text-popover-foreground! hover:bg-accent! hover:text-accent-foreground!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
