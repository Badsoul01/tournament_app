"use strict";
/* Preparation of Pyodide for creating a tournament. No SQLite/tournament side effects. */
(() => {
  // Připrav Python jednou, jakmile organizátor začne pracovat s formulářem.
  // Nevytváří žádný turnaj ani SQLite soubor.
  let preparedPromise = null;
  async function prepareCreateRuntime() {
    if (preparedPromise) return preparedPromise;
    preparedPromise = (async () => {
      const start = performance.now();
      const py = await getRuntime();
      await py.loadPackage(['sqlalchemy', 'micropip']);
      try {
        py.runPython('import flask, flask_sqlalchemy');
      } catch (error) {
        await py.runPythonAsync(
          "import micropip\nawait micropip.install(['flask', 'flask-sqlalchemy'])"
        );
      }
      await ensureEngineFiles(py);
      // Zdroje načteme dopředu, aby při kliknutí nezdržovalo jejich vyhledávání.
      // Release-pinned by the service worker CORE cache. Avoid a stale engine-source
      // cache from an earlier PWA version when the generator changes.
      const response = await fetch(new URL('./offline_create.py', location.href));
      if (!response.ok) throw new Error(`offline_create.py: HTTP ${response.status}`);
      const code = await response.text();
      // Stejný importní kontext jako v offline_create.py, ale bez vytváření turnaje.
      await py.runPythonAsync(`
import sys, types
for name in ('app', 'app.models', 'app.services', 'app.services.utils', 'app.services.tournament'):
    if name not in sys.modules:
        module = types.ModuleType(name)
        module.__path__ = ['/home/pyodide/' + name.replace('.', '/')]
        sys.modules[name] = module
module_name = 'app.services.tournament.setupwizard'
if module_name not in sys.modules:
    module = types.ModuleType(module_name)
    module.SetupWizard = type('SetupWizard', (), {})
    sys.modules[module_name] = module
from app.models.models import db
from app.services.tournament.tournament import Tournament
`);
      console.log(`[PWA PREWARM] Python připraven: ${Math.round(performance.now() - start)} ms`);
      return {py, code};
    })().catch(err => {
      preparedPromise = null; // po chybě lze přípravu při kliknutí zkusit znovu
      throw err;
    });
    return preparedPromise;
  }

  window.offlineCreateRuntime = Object.freeze({ prepareCreateRuntime });
})();
