from pymongo import AsyncMongoClient, ASCENDING, DESCENDING
from .config import settings

client: AsyncMongoClient | None = None


async def connect_database():
    global client
    client = AsyncMongoClient(
        settings.mongodb_uri,
        serverSelectionTimeoutMS=10_000,
        connectTimeoutMS=10_000,
        retryWrites=True,
    )
    database = client[settings.mongodb_database]
    await database.command("ping")
    await database.sessions.create_index([("createdAt", DESCENDING)])
    await database.transcript_chunks.create_index(
        [("sessionId", ASCENDING), ("chunkId", ASCENDING)], unique=True
    )
    await database.transcript_chunks.create_index(
        [("sessionId", ASCENDING), ("timestamp", ASCENDING), ("chunkId", ASCENDING)]
    )
    await database.notes.create_index([("sessionId", ASCENDING)], unique=True)
    await database.fact_checks.create_index(
        [("sessionId", ASCENDING), ("checkedAt", DESCENDING)]
    )
    await database.fact_check_jobs.create_index("updatedAt", expireAfterSeconds=86_400)
    await database.ai_rate_limits.create_index("createdAt", expireAfterSeconds=172_800)
    await database.fact_check_jobs.create_index([("updatedAt", ASCENDING)])
    return database


async def close_database():
    global client
    if client is not None:
        await client.close()
        client = None
