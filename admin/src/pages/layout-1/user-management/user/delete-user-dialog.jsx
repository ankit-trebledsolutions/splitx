import { AlertTriangle } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/**
 * Confirmation for deleting an account.
 *
 * Deletion is permanent and cascades: the server removes the person's groups,
 * expenses, photos, chats and uploaded files, not just the account row. Until
 * now this happened on a single click of a menu item, with nothing between the
 * click and the data being gone.
 *
 * The list below is what the server actually does (see
 * backend/src/services/userDeletion.service.js), so it is worth keeping the two
 * in step if that changes.
 */
const WIPED = [
  'Their account, profile and sign-in',
  'Groups where they were the only member, including every expense and photo in them',
  'Expenses they paid for, and their share of expenses others paid for',
  'Their tasks, reminders, saved places, stays and itinerary days',
  'Their photos and uploaded files',
  'Their private chats and messages',
];

/**
 * The second question, shown when the server refused the first delete because
 * the person still owes money, or is owed some, in groups shared with others.
 * Confirming deletes anyway (userDeletion.service.js, `force`).
 */
function StillDeleteContent({ user, blocked }) {
  return (
    <AlertDialogHeader>
      <AlertDialogTitle className="flex items-center gap-2">
        <AlertTriangle className="size-5 text-destructive" />
        Still delete {user?.name || 'this account'}?
      </AlertDialogTitle>
      <AlertDialogDescription asChild>
        <div className="space-y-3">
          <p>
            <span className="font-semibold text-foreground">
              This person has expenses still pending with other members:
            </span>
          </p>
          <ul className="list-disc space-y-1 ps-5 text-sm">
            {blocked.map((group) => (
              <li key={group.id}>
                <span className="font-medium text-foreground">{group.name}</span>
                {' — '}
                {group.expenses} pending {group.expenses === 1 ? 'expense' : 'expenses'}
              </li>
            ))}
          </ul>
          <p className="text-sm">If you delete anyway:</p>
          <ul className="list-disc space-y-1 ps-5 text-sm">
            <li>Expenses they paid for are removed, so nobody owes them for those any more.</li>
            <li>Their share of expenses others paid is taken out, so nobody is owed it any more.</li>
            <li>Payments recorded to or from them are removed.</li>
          </ul>
          <p className="text-sm font-semibold text-foreground">
            The other members&apos; balances in these groups will change. This cannot be undone.
          </p>
        </div>
      </AlertDialogDescription>
    </AlertDialogHeader>
  );
}

export default function DeleteUserDialog({ user, blocked, open, onOpenChange, onConfirm, isDeleting }) {
  const secondStep = Array.isArray(blocked);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        {secondStep ? (
          <StillDeleteContent user={user} blocked={blocked} />
        ) : (
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-5 text-destructive" />
            Delete {user?.name || 'this account'}?
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              <p>
                <span className="font-semibold text-foreground">
                  This permanently erases their data. It cannot be undone.
                </span>{' '}
                The following is wiped from the database:
              </p>
              <ul className="list-disc space-y-1 ps-5 text-sm">
                {WIPED.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="text-sm">
                Groups shared with other people are kept — the person is simply removed
                from them. If they still owe money, or are owed any, the deletion will be
                refused first and you will be told where, then asked whether to delete
                anyway.
              </p>
              <p className="text-sm">
                To block someone without erasing anything, close this and use{' '}
                <span className="font-medium text-foreground">Block User</span> instead.
                That is reversible.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(event) => {
              // Kept open while the request runs, so the spinner is visible and
              // a second click cannot fire a second delete.
              event.preventDefault();
              onConfirm();
            }}
            disabled={isDeleting}
          >
            {isDeleting ? 'Deleting…' : secondStep ? 'Confirm delete' : 'Delete permanently'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
