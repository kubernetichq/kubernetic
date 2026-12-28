import type { ReactNode } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  destructive,
  onConfirm,
  children,
  className,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  destructive?: boolean
  onConfirm: () => void
  children?: ReactNode
  /** On the dialog: a width, for one that shows more than a sentence. */
  className?: string
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {/* A click outside cancels, as it closes any other dialog. */}
      <AlertDialogContent className={className} onOverlayClick={() => onOpenChange(false)}>
        <AlertDialogHeader className="grid-cols-1">
          {/* As wide as the dialog, for a title with something floated right, and no wider: a long name in it is cut or wraps. */}
          <AlertDialogTitle className="w-full wrap-break-word">{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive-solid" : "default"} onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
