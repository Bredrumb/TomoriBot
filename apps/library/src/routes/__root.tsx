import "@fontsource-variable/nunito";
import { createRootRoute, HeadContent, Scripts, useParams } from "@tanstack/react-router";
import { publicPreview } from "../access";
import { getLibrary } from "../library";
import { libraryCopyByLocale, LocaleContext } from "../libraryCopy";
import { App } from "../main";
import "../style.css";

export const Route = createRootRoute({
  loader: () => getLibrary(),
  staleTime: Infinity,
  component: Library,
});

function Library() {
  const data = Route.useLoaderData();
  const { id } = useParams({ strict: false });
  const copy = libraryCopyByLocale[data.locale];
  const preview = publicPreview(
    data.personas.find((person) => person.id === id),
    data.origin,
  );
  const title = preview?.title ?? copy.title;

  return (
    <html lang={data.locale} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex,nofollow" />
        <link rel="icon" href="/tomori.svg" type="image/svg+xml" />
        <title>{title}</title>
        <meta property="og:title" content={title} />
        <meta property="og:description" content={preview?.description ?? copy.description} />
        <meta property="og:site_name" content={copy.title} />
        {preview && <meta property="og:image" content={preview.image} />}
        <meta name="twitter:card" content="summary_large_image" />
        <script>{`try { if (localStorage.getItem("theme") === "light") document.documentElement.dataset.theme = "light" } catch {}`}</script>
        <HeadContent />
      </head>
      <body>
        <LocaleContext value={data.locale}>
          <App library={data} id={id} />
        </LocaleContext>
        <Scripts />
      </body>
    </html>
  );
}
