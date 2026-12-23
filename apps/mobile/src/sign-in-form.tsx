import { SignInForm as CoreForm, type SignInFormProps } from '@macrotracker/mobile-core';

export type { SignInValues } from '@macrotracker/mobile-core';

/** The sign-in form, asking for a MacroTracker server. */
export function SignInForm(props: Omit<SignInFormProps, 'appName'>) {
  return <CoreForm appName="MacroTracker" {...props} />;
}
