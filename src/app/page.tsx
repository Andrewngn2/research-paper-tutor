import { redirect } from "next/navigation";

/** A local install has no public landing page (T0143): the app opens straight into the workspace. */
export default function Home(): never {
  redirect("/dashboard");
}
