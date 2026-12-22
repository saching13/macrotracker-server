import { type LinkProps, useBlocker, useNavigate, useRouter } from '@tanstack/react-router';
import { createContext, type ReactNode, use, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AppButton } from './Buttons';
import { useConfirm } from './Confirm';
import { ErrorText } from './Status';

/** The places in the top bar an editor fills: before the title, and before the profile button. */
export const BarSlots = createContext<{ start: HTMLElement | null; end: HTMLElement | null }>({
  start: null,
  end: null,
});

export const DISCARD = {
  title: 'Discard Changes?',
  message: 'What you changed on this page hasn’t been saved.',
  action: 'Discard',
  destructive: true,
};

/** Whether the open page has changes that would be lost, for what leaves without navigating (Sign Out). */
let unsaved = 0;
export const hasUnsaved = () => unsaved > 0;

/** Goes back to the page this one was opened from, or to `to` when it was opened by its address; asks nothing. */
export function useLeave(to: LinkProps['to'], params?: Record<string, string>) {
  const { history } = useRouter();
  const navigate = useNavigate();
  return () => {
    if (history.canGoBack()) history.back({ ignoreBlocker: true });
    else {
      void navigate({ to, params: params as LinkProps['params'], replace: true, ignoreBlocker: true });
    }
  };
}

/** Asks before the page is left, however it's left, while it has changes that would be lost. */
export function useUnsaved(dirty: boolean) {
  const confirm = useConfirm();
  const ask = useCallback(async () => !(await confirm(DISCARD)), [confirm]);
  useBlocker({ shouldBlockFn: ask, enableBeforeUnload: true, disabled: !dirty });
  useEffect(() => {
    if (!dirty) return;
    unsaved++;
    return () => {
      unsaved--;
    };
  }, [dirty]);
}

/**
 * A page that edits something: Cancel and Save stay in the top bar, and
 * leaving with unsaved changes asks first, however it's left. Enter in a field
 * never saves.
 */
export function Editor({
  title,
  dirty,
  canSave = true,
  busy = false,
  onSave,
  cancelTo,
  cancelParams,
  error,
  children,
}: {
  title: string;
  /** Whether anything changed. */
  dirty: boolean;
  canSave?: boolean;
  busy?: boolean;
  onSave: () => void;
  /** Where Cancel goes when the page was opened by its address. */
  cancelTo: LinkProps['to'];
  cancelParams?: Record<string, string>;
  error?: Error | string | null;
  children: ReactNode;
}) {
  const confirm = useConfirm();
  const { start, end } = use(BarSlots);
  const back = useLeave(cancelTo, cancelParams);
  useUnsaved(dirty);
  const cancel = async () => {
    if (!dirty || (await confirm(DISCARD))) back();
  };
  return (
    <>
      {start &&
        createPortal(
          <AppButton kind="plain" onClick={() => void cancel()}>
            Cancel
          </AppButton>,
          start,
        )}
      {end &&
        createPortal(
          <AppButton kind="filled" disabled={!canSave || busy} onClick={onSave}>
            {busy ? 'Saving…' : 'Save'}
          </AppButton>,
          end,
        )}
      <div className="page-head">
        <h1 tabIndex={-1}>{title}</h1>
      </div>
      {/* What is typed after Save was pressed would be lost when the page closes. */}
      <div className="page-body" inert={busy}>
        <ErrorText error={error} />
        {children}
      </div>
    </>
  );
}
