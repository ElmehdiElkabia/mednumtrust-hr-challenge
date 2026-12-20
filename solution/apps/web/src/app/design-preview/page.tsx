import { notFound } from "next/navigation";

export default async function DesignPreviewPage() {
  if (process.env.NODE_ENV === "development") {
    const { DesignPreview } = await import("./preview");
    return <DesignPreview />;
  }
  notFound();
}
