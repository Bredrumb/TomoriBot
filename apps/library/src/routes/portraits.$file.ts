import { createFileRoute } from "@tanstack/react-router";
import { artwork } from "../catalog.server";
import { readSession } from "../session.server";

export const Route = createFileRoute("/portraits/$file")({
  server: {
    handlers: {
      GET: ({ params }) => artwork(params.file, readSession()),
    },
  },
});
