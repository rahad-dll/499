from fastapi import HTTPException, UploadFile

from config import MAX_UPLOAD_BYTES


async def read_upload(file: UploadFile) -> bytes:
    """Read an uploaded file, refusing anything over the size limit."""
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"file larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB")
    return data
