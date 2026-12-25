import { Portal } from "@/components/delegate/Portal";
import { Field, Button, Paper } from "@/components/ui";
import { cabinetView } from "@/server/crisis/view";
import { getDb } from "@/server/db/client";
import { portalState } from "@/server/portal/delegate";
import { currentPrincipal } from "@/server/web";

const ERRORS: Record<string, string> = {
  refused: "That code was not accepted. Check it, or ask the Board for a new one.",
  wait: "Too many attempts from this network. Wait five minutes, then try again.",
};

export default async function DelegatePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const delegate = await currentPrincipal("delegate");
  if (delegate) {
    const crisis = cabinetView(getDb(), delegate.id);
    return <Portal initial={portalState(getDb(), delegate)} crisis={crisis.available} />;
  }

  const { error } = await searchParams;
  return (
    <>
      <h1 className="editorial-title">Delegate Portal</h1>
      <p className="muted mb-5 mt-1">CISMUN XIII DISEC</p>
      <Paper title="Enter your delegation's code">
        <form method="post" action="/api/delegate/sign-in" className="grid gap-4">
          <Field
            id="code"
            name="code"
            label="Access code"
            placeholder="XXXX-XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            help="The Executive Board gives one code to each delegation."
            error={error ? (ERRORS[error] ?? ERRORS.refused) : undefined}
            required
          />
          <Button type="submit">Sign in</Button>
        </form>
      </Paper>
    </>
  );
}
