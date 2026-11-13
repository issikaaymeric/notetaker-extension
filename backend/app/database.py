from pymongo import AsyncMongoClient
from .config import settings

client: AsyncMongoClient | None = None


async def connect_database():
    global client
    client = AsyncMongoClient(settings.mongodb_uri)
    database = client[settings.mongodb_database]
    await database.command("ping")
    await database.sessions.create_index("createdAt")
    await database.transcript_chunks.create_index(
        [("sessionId", 1), ("chunkId", 1)], unique=True
    )
    await database.transcript_chunks.create_index([("sessionId", 1), ("timestamp", 1)])
    await database.notes.create_index([("sessionId", 1), ("updatedAt", -1)])
    await database.fact_checks.create_index([("sessionId", 1), ("checkedAt", -1)])
    return database


async def close_database():
    global client
    if client is not None:
        await client.close()
        client = None
