"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import { AccessNotice } from "../components/access-notice";
import styles from "./sign-in-form.module.css";

export function SignInForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setSubmitting(true);

    try {
      const { error } = await createSupabaseBrowserClient().auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setErrorMessage("Sign-in failed. Check your Fairwind credentials and try again.");
        return;
      }
      setPassword("");
      router.refresh();
    } catch {
      setErrorMessage("The sign-in service is unavailable. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AccessNotice sectionClassName={styles.panel}>
      <p>FAIRWIND SUPPORT</p>
      <h1>Sign in to your Fairwind account</h1>
      <p>
        Your workspace and subscription details are loaded using your signed-in
        account and its existing access policies.
      </p>
      <form className={styles.form} onSubmit={handleSubmit}>
        <label>
          Email
          <input
            autoComplete="email"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label>
          Password
          <input
            autoComplete="current-password"
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </label>
        {errorMessage && (
          <p className={styles.error} role="alert">
            {errorMessage}
          </p>
        )}
        <button disabled={submitting} type="submit">
          {submitting ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </AccessNotice>
  );
}
