import { redirect } from "next/navigation";
import { Button, Field, Paper } from "@/components/ui";
import { currentPrincipal } from "@/server/web";

export const metadata = { title: "Board sign in" };

const ERRORS: Record<string, string> = {
  refused: "That name and password were not accepted.",
  wait: "Too many attempts. Wait five minutes, then try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentPrincipal("eb")) redirect("/chamber");
  const { error } = await searchParams;
  return (
    <main className="gate">
      <h1 className="editorial-title">The Secretariat</h1>
      <p className="muted mb-5 mt-1">CISMUN XIII DISEC, Executive Board</p>
      <Paper title="Board sign in">
        <form method="post" action="/api/eb/sign-in" className="grid gap-4">
          <Field id="username" name="username" label="Username" autoComplete="username" required />
          <Field
            id="password"
            name="password"
            label="Password"
            type="password"
            autoComplete="current-password"
            error={error ? (ERRORS[error] ?? ERRORS.refused) : undefined}
            required
          />
          <Button type="submit" className="justify-self-start">
            Sign in
          </Button>
        </form>
      </Paper>
    </main>
  );
}
