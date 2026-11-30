'use client';

import { useActionState } from 'react';
import { signInAction, type SignInState } from '@/lib/actions/auth';
import { Button } from '@/components/ui/Button';

const initial: SignInState = { error: null, email: '' };

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signInAction, initial);
  return (
    <form action={action} noValidate className="grid gap-3">
      <input type="hidden" name="next" value={next} />
      <div>
        <label htmlFor="email" className="fl">
          Work email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          className="inp"
          defaultValue={state.email}
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? 'sign-in-error' : undefined}
        />
      </div>
      <div>
        <label htmlFor="password" className="fl">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="inp"
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? 'sign-in-error' : undefined}
        />
      </div>
      {state.error ? (
        <p id="sign-in-error" className="err mt-0" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" disabled={pending} className="mt-1 justify-center py-[7px]">
        {pending ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
