from __future__ import annotations

import uuid


async def test_cannot_select_foreign_workspace(register) -> None:
    alice = await register("Alice Example")
    bob = await register("Bob Example")
    r = await alice.get("/api/v1/workspaces/current/members", workspace_id=bob.workspace_id)
    assert r.status_code == 404  # no existence leak
    r = await alice.get("/api/v1/workspaces/current/members", workspace_id=str(uuid.uuid4()))
    assert r.status_code == 404


async def test_invite_existing_user_and_roles(register) -> None:
    owner = await register("Olivia Owner")
    member = await register("Max Member")
    r = await owner.post("/api/v1/workspaces/current/members", json={"email": member.email, "role": "member"})
    assert r.status_code == 201 and r.json()["status"] == "added"
    member_id = r.json()["member"]["id"]

    # The member can now see the owner's workspace...
    r = await member.get("/api/v1/workspaces/current/members", workspace_id=owner.workspace_id)
    assert r.status_code == 200 and len(r.json()) == 2
    # ...but cannot manage members.
    r = await member.post("/api/v1/workspaces/current/members", json={"email": "x@example.com"}, workspace_id=owner.workspace_id)
    assert r.status_code == 403
    # Owner promotes to admin; admins cannot grant owner.
    r = await owner.patch(f"/api/v1/workspaces/current/members/{member_id}", json={"role": "admin"})
    assert r.status_code == 200 and r.json()["role"] == "admin"
    r = await member.patch(f"/api/v1/workspaces/current/members/{member_id}", json={"role": "owner"}, workspace_id=owner.workspace_id)
    assert r.status_code == 403


async def test_invite_new_email_is_accepted_on_registration(register, client) -> None:
    owner = await register("Ivy Owner")
    r = await owner.post("/api/v1/workspaces/current/members", json={"email": "newbie@example.com", "role": "admin"})
    assert r.status_code == 201 and r.json()["status"] == "invited"
    newbie = await register("New Bie", email="newbie@example.com")
    roles = {w["id"]: w["role"] for w in newbie.data["workspaces"]}
    assert roles[owner.workspace_id] == "admin"


async def test_last_owner_cannot_leave_or_be_demoted(register) -> None:
    owner = await register("Solo Owner")
    members = (await owner.get("/api/v1/workspaces/current/members")).json()
    my_id = members[0]["id"]
    r = await owner.patch(f"/api/v1/workspaces/current/members/{my_id}", json={"role": "member"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "last_owner"
    r = await owner.delete(f"/api/v1/workspaces/current/members/{my_id}")
    assert r.status_code == 422


async def test_only_owner_can_delete_workspace(register) -> None:
    owner = await register("Del Owner")
    admin = await register("Ada Admin")
    await owner.post("/api/v1/workspaces/current/members", json={"email": admin.email, "role": "admin"})
    r = await admin.delete(f"/api/v1/workspaces/{owner.workspace_id}")
    assert r.status_code == 403
    # Your only workspace can't be deleted (the account would be left with none).
    r = await owner.delete(f"/api/v1/workspaces/{owner.workspace_id}")
    assert r.status_code == 409 and r.json()["error"]["code"] == "last_workspace"
    assert (await owner.post("/api/v1/workspaces", json={"name": "Second"})).status_code == 201
    r = await owner.delete(f"/api/v1/workspaces/{owner.workspace_id}")
    assert r.status_code == 204


async def test_create_and_rename_workspace(register) -> None:
    s = await register("Wes Example")
    r = await s.post("/api/v1/workspaces", json={"name": "Research Team"})
    assert r.status_code == 201 and r.json()["slug"] == "research-team"
    ws_id = r.json()["id"]
    r = await s.patch(f"/api/v1/workspaces/{ws_id}", json={"slug": "research"})
    assert r.status_code == 200 and r.json()["slug"] == "research"
    assert len((await s.get("/api/v1/workspaces")).json()) == 2
