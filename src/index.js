// Vandagen – toegangsworker
// Stuurt /api-verzoeken door naar de Google-worker (service binding)
// en serveert verder de bestanden uit de map public/.

const API_ROUTES = {
  "/api/agenda": "/",
  "/api/weekagenda": "/weekagenda",
  "/api/tasks": "/tasks",
  "/api/tasks/complete": "/tasks/complete"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const doel = API_ROUTES[url.pathname];

    if (doel !== undefined) {
      const zoekterm = url.pathname === "/api/weekagenda" ? url.search : "";
      return env.AGENDA_SERVICE.fetch(
        new Request("https://internal" + doel + zoekterm, request)
      );
    }

    if (url.pathname.startsWith("/api/")) {
      return new Response("Niet gevonden", { status: 404 });
    }

    return env.ASSETS.fetch(request);
  }
};
