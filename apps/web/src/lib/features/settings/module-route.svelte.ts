import { goto, invalidate } from "$app/navigation";
import { page } from "$app/state";
import { isSettingsRoute, provideSettingsRoute, type SettingsForm, type SettingsRoute } from "./settings-route.ts";
import { provideSettingsSearch } from "./settings-search.ts";

/**
 * Lets settings components (`SettingsTopics`, a page's topics and one-shot queries) run on a view's own route, such as
 * Projects or Connectors: the route is the page itself, never the Settings overlay, and there is no settings search.
 * `scope`: the view's path; its pages own the URL only while one of them is open and Settings is not over it, so a
 * late call (after an await) never changes another page's address. `form`: the page's form action result, when the
 * route has actions.
 */
export function provideModuleRoute<Form = SettingsForm>(options: {
  scope: string;
  form?: () => Form;
}): SettingsRoute<Form> {
  const owned = () =>
    (page.url.pathname === options.scope || page.url.pathname.startsWith(`${options.scope}/`)) &&
    !isSettingsRoute(page.shallow?.route?.id);

  // Query and fragment changes stay in the current history entry, scroll and focus included.
  const replace = (url: URL) => goto(url, { replace: true, reset: false, state: page.state });

  const route: SettingsRoute<Form> = {
    get url() {
      return page.url;
    },
    get params() {
      return page.params;
    },
    inOverlay: false,
    get form(): Form {
      return options.form ? options.form() : page.form;
    },
    async consumeQuery(name) {
      if (!owned() || !page.url.searchParams.has(name)) return false;
      const url = new URL(page.url.href);
      url.searchParams.delete(name);
      await replace(url);

      return true;
    },
    async selectTopic(hash) {
      if (!owned() || page.url.hash === hash) return;
      const url = new URL(page.url.href);
      url.hash = hash;
      await replace(url);
    },
    // A view's page is not an overlay: there is nothing to close.
    close: () => undefined,
    async refresh(dependency) {
      await invalidate(dependency, true);
    },
  };

  provideSettingsRoute(route);
  provideSettingsSearch({ query: "", panel: undefined });

  return route;
}
