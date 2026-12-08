"""Convert ordered photographs to searchable pages without a second OCR pass."""
from io import BytesIO
from pathlib import Path

from fastapi import HTTPException
from PIL import Image, ImageOps
from pypdf import PdfReader, PdfWriter

from app import ocr


def image_pages(files, limit):
    if not 1 <= len(files) <= 12:
        raise HTTPException(422,"Select between 1 and 12 image pages.")
    writer=PdfWriter()
    writer.add_metadata({"/PortalImagePages":"1"})
    texts=[]
    total=pixels=0
    for index,file in enumerate(files,1):
        fmt={".jpg":"JPEG",".jpeg":"JPEG",".png":"PNG"}.get(Path(file.filename or "").suffix.lower())
        if not fmt:
            raise HTTPException(422,f"Page {index}: select PNG/JPG images, or a single document.")
        raw=file.file.read(limit-total+1)
        total+=len(raw)
        if total>limit:
            raise HTTPException(413,f"Selected pages exceed {limit//1_000_000} MB.")
        try:
            with Image.open(BytesIO(raw)) as image:
                pixels+=image.width*image.height
                if image.format!=fmt or getattr(image,"n_frames",1)!=1:
                    raise ValueError()
                if image.width*image.height>20_000_000 or pixels>60_000_000:
                    raise HTTPException(413,f"Page {index}: image resolution exceeds the upload limit.")
                page=ImageOps.exif_transpose(image).convert("RGBA")
                bg=Image.new("RGB",page.size,"white")
                bg.paste(page,mask=page.getchannel("A"))
        except (OSError,ValueError,Image.DecompressionBombError) as exc:
            raise HTTPException(422,f"Page {index}: not a readable PNG/JPEG image.") from exc
        try:
            ocr._ensure_tesseract()
            searchable=ocr.pytesseract.image_to_pdf_or_hocr(bg,lang="+".join(ocr.ocr_languages()),
                                                            extension="pdf",timeout=45)
            pdf=PdfReader(BytesIO(searchable))
            text=pdf.pages[0].extract_text().strip()
        except Exception as exc:
            raise HTTPException(503,f"Page {index}: OCR could not complete. Check the OCR service and retry.") from exc
        if not text:
            raise HTTPException(422,f"Page {index}: no readable text. Upload a clearer image.")
        texts.append(text)
        writer.add_page(pdf.pages[0])
    output=BytesIO()
    writer.write(output)
    return output.getvalue(),"\n".join(texts)
