import { redirect } from "next/navigation";

/** There is no marketing site in this app; send visitors to the dashboard. */
export default function Home() {
  redirect("/dashboard");
}
