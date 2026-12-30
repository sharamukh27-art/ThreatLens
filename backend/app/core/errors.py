from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str, details=None):
        self.status, self.code, self.message, self.details = status, code, message, details


def not_found(what: str) -> AppError:
    return AppError(404, "not_found", f"{what} was not found in this organisation.")


def install(app: FastAPI) -> None:
    def body(code, message, details=None):
        return {"error": {"code": code, "message": message, "details": details}}

    @app.exception_handler(AppError)
    async def _app(_: Request, e: AppError):
        return JSONResponse(body(e.code, e.message, e.details), e.status)

    @app.exception_handler(RequestValidationError)
    async def _val(_: Request, e: RequestValidationError):
        details = [{"field": ".".join(map(str, x["loc"][1:])), "message": x["msg"]} for x in e.errors()]
        return JSONResponse(body("validation_error", details[0]["message"] if details else "Invalid request", details), 422)
