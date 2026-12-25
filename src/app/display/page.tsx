import { LiveDisplay } from "@/components/display/LiveDisplay";
import { FullScreenControl } from "@/components/FullScreenControl";
import { Button, Field, Paper } from "@/components/ui";
import { getDb } from "@/server/db/client";
import { getProgramme } from "@/server/display";
import { currentPrincipal } from "@/server/web";

const ERRORS: Record<string, string> = {
  refused: "That display key was not accepted.",
  wait: "Too many attempts. Wait five minutes, then try again.",
};

export default async function DisplayPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  // A paired display, or a Board member checking the scene.
  const allowed = (await currentPrincipal("display")) ?? (await currentPrincipal("eb"));

  if (!allowed) {
    const { error } = await searchParams;
    return (
      <main className="gate">
        <h1 className="editorial-title mb-5">Chamber Display</h1>
        <Paper title="Pair this screen">
          <form method="post" action="/api/display/pair" className="grid gap-4">
            <Field
              id="key"
              name="key"
              label="Display key"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              error={error ? (ERRORS[error] ?? ERRORS.refused) : undefined}
              required
            />
            <Button type="submit" className="justify-self-start">
              Pair display
            </Button>
          </form>
        </Paper>
      </main>
    );
  }

  return (
    <main className="stage">
      <LiveDisplay initial={getProgramme(getDb())} />
      <FullScreenControl />
    </main>
  );
}
