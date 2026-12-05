"""Staging-only, isolated offline PWA at /offline/.

Register from create_app() exclusively when OFFLINE_SYNC_STAGING=1.
Never expose arbitrary project files; only the approved Python engine modules.
"""
from pathlib import Path
from flask import Blueprint, current_app, abort, send_from_directory, jsonify

offline_pwa_bp = Blueprint("offline_pwa", __name__, url_prefix="/offline")

# Public Python source files that are already executed in the browser by Pyodide.
# Never add configuration, credentials, .env, or other server-only modules here.
ENGINE_ALLOWLIST = frozenset({
    "app/models/models.py",
    "app/services/utils/transaction.py",
    "app/services/utils/player.py",
    "app/services/utils/match.py",
    "app/services/tournament/groupmanager.py",
    "app/services/tournament/playoff.py",
    "app/services/tournament/seedingengine.py",
    "app/services/tournament/tournament.py",
    "app/web/webmanager.py",
})


def _asset_dir():
    return Path(current_app.static_folder) / "offline"


@offline_pwa_bp.get("/")
def offline_home():
    response = send_from_directory(_asset_dir(), "index.html")
    response.headers["Cache-Control"] = "no-store"
    return response


@offline_pwa_bp.get("/groups")
@offline_pwa_bp.get("/playoff")
@offline_pwa_bp.get("/consolation")
@offline_pwa_bp.get("/results")
def offline_phase_page():
    # Shared shell: each view reads the same IndexedDB SQLite.
    response = send_from_directory(_asset_dir(), "index.html")
    response.headers["Cache-Control"] = "no-store"
    return response




@offline_pwa_bp.get("/seeding-data")
def offline_seeding_data():
    """Current public seeding maps; staging PWA, not part of shell cache.

    This is derived from the exact same query as SetupWizard, not from
    the in-progress local tournament. The frontend stores it separately.
    """
    from datetime import datetime, timezone
    from app.services.utils.queries import get_players_ranking_map
    from app.models.models import Tournament as TournamentModel

    last = (TournamentModel.query.filter_by(is_finished=True)
            .order_by(TournamentModel.date.desc(), TournamentModel.id.desc())
            .first())
    response = jsonify({
        "schema_version": 1,
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "last_tournament": {
            "tournament": ({"id": last.id, "name": last.name,
                            "date": last.date.date().isoformat() if hasattr(last.date, "date")
                            else str(last.date)} if last else None),
            "ranking": get_players_ranking_map("last_tournament"),
        },
        "global_rank": {"ranking": get_players_ranking_map("global_rank")},
    })
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@offline_pwa_bp.get("/engine/<path:module>")
def offline_python_module(module):
    if module not in ENGINE_ALLOWLIST:
        abort(404)
    # current_app.root_path points to the package's app/ directory.
    project_root = Path(current_app.root_path).parent
    response = send_from_directory(project_root, module, mimetype="text/x-python")
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@offline_pwa_bp.get("/<path:filename>")
def offline_asset(filename):
    # Only direct files in app/static/offline; disallow subdirectories, .env etc.
    if '/' in filename or filename.startswith('.') or filename not in {
        'index.html', 'app.js', 'offline_storage.js', 'style.css', 'sw.js',
        'engine_dry_run.js', 'engine_dry_run.py',
        'offline_create.js', 'offline_create_runtime.js', 'offline_create.py',
        'real_match.js', 'real_match.py', 'real_match_edit.py',
        'local_finish_stage.js', 'sync_stage.js', 'offline_nav.js', 'live_style.css',
        'live_perchanment.css', 'live_nav.css', 'live_tournament.css', 'offline_live_adapter.css',
        'offline_player_catalog_data.js', 'offline_player_catalog.js', 'offline_player_catalog.css', 'offline_group_draft.js',
        'offline_group_draft_logic.js', 'offline_group_draft.css', 'offline_groups_live.js',
        'offline_groups_live.css', 'offline_playoff_live.js',
        'offline_playoff_live.css', 'offline_results_live.js',
        'offline_results_live.css', 'manifest.webmanifest',
        'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
        'release.js',
    }:
        abort(404)
    response = send_from_directory(_asset_dir(), filename)
    if filename == 'sw.js':
        response.headers['Service-Worker-Allowed'] = '/offline/'
        response.headers['Cache-Control'] = 'no-cache'
    return response
