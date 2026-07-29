import logging
import os

from flask import Flask, jsonify

from .config import Config
from .db import SessionLocal, init_db
from .routes import ApiError, api, web

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)


def create_app() -> Flask:
    app = Flask(__name__, static_folder="../static", template_folder="../templates")
    app.config.from_object(Config)
    app.json.sort_keys = False

    app.register_blueprint(web)
    app.register_blueprint(api, url_prefix="/api")

    @app.errorhandler(ApiError)
    def handle_api_error(err: ApiError):
        return jsonify({"error": err.message}), err.status

    @app.errorhandler(404)
    def handle_404(_err):
        return jsonify({"error": "Recurso no encontrado"}), 404

    @app.errorhandler(Exception)
    def handle_unexpected(err: Exception):
        app.logger.exception("Unhandled error: %s", err)
        return jsonify({"error": "Error interno del servidor"}), 500

    @app.teardown_appcontext
    def remove_session(_exc=None):
        SessionLocal.remove()

    init_db()
    return app
