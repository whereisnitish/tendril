from fastapi import APIRouter

from app.api.v1.endpoints import (
    agents,
    analytics,
    api_keys,
    artifacts,
    auth,
    browser_sessions,
    conversations,
    executions,
    health,
    integrations,
    internal,
    settings,
    tasks,
    users,
    workflows,
    workspaces,
    ws,
)

api_router = APIRouter()
for module_router in (
    health.router,
    auth.router,
    users.router,
    workspaces.router,
    integrations.router,
    api_keys.router,
    agents.router,
    tasks.router,
    executions.router,
    artifacts.exports_router,
    artifacts.router,
    browser_sessions.router,
    workflows.router,
    conversations.router,
    analytics.router,
    settings.router,
    internal.router,
    ws.router,
):
    api_router.include_router(module_router)
