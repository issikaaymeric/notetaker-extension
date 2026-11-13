from motor.motor_asyncio import AsyncIOMotorClient
from .config import settings

client: AsyncIOMotorClient | None = None


async def connect_database():
    global client
    client = AsyncIOMotorClient(settings.mongodb_uri)
    database = client[settings.mongodb_database]
    await database.command("ping")
    await database.sessions.create_index("createdAt")
    await database.transcript_chunks.create_index(
        [("sessionId", 1), ("chunkId", 1)], unique=True
    )
    await database.transcript_chunks.create_index([("sessionId", 1), ("timestamp", 1)])
    await database.notes.create_index([("sessionId", 1), ("updatedAt", -1)])
    return database


async def close_database():
    global client
    if client is not None:
        client.close()
        client = None