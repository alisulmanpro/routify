"""Profile picture: POST/DELETE /auth/me/avatar."""
from __future__ import annotations

from app.services import storage_service as storage

from .test_api import rider

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64


async def test_avatar_can_be_set_replaced_and_removed(client):
    _, auth = await rider(client, "avatar@example.com")
    assert (await client.get("/api/v1/auth/me", headers=auth)).json()["data"]["avatarUrl"] is None

    first = await client.post("/api/v1/auth/me/avatar", headers=auth, files={"photo": ("a.jpg", JPEG, "image/jpeg")})
    assert first.status_code == 200, first.text
    url = first.json()["data"]["avatarUrl"]
    assert url and "/api/v1/files/avatars/" in url
    assert (await client.get("/api/v1/auth/me", headers=auth)).json()["data"]["avatarUrl"]
    assert (await client.get(url)).status_code in (200, 307)

    second = await client.post("/api/v1/auth/me/avatar", headers=auth, files={"photo": ("b.jpg", JPEG + b"\x01", "image/jpeg")})
    assert second.status_code == 200 and second.json()["data"]["avatarUrl"] != url
    key = url.split("/api/v1/files/", 1)[1].split("?", 1)[0]
    assert not (storage.root() / key).exists(), "the old picture is deleted"

    gone = await client.delete("/api/v1/auth/me/avatar", headers=auth)
    assert gone.status_code == 200 and gone.json()["data"]["avatarUrl"] is None


async def test_avatar_rejects_a_missing_or_non_image_file(client):
    _, auth = await rider(client, "avatar-bad@example.com")
    assert (await client.post("/api/v1/auth/me/avatar", headers=auth)).status_code == 400
    bad = await client.post("/api/v1/auth/me/avatar", headers=auth, files={"photo": ("a.jpg", b"not an image at all", "image/jpeg")})
    assert bad.status_code in (400, 415, 422)
