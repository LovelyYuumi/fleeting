use crate::error::AppResult;
use crate::models::OcrResult;

/// Performs offline text recognition using the host OS native OCR engine:
/// - macOS: Vision Framework (`VNRecognizeTextRequest`, accurate level, zh-Hans/zh-Hant/en-US)
/// - Windows: `Windows.Media.Ocr` (prefers `zh-Hans-CN`, falls back to user profile language with warning)
#[cfg(target_os = "macos")]
pub fn recognize_image_bytes(bytes: &[u8]) -> AppResult<OcrResult> {
    use crate::error::AppError;
    use objc2::AnyThread;
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSString};
    use objc2_vision::{
        VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel,
    };

    if bytes.is_empty() {
        return Err(AppError::InvalidInput("Empty image data".into()));
    }

    let data = NSData::with_bytes(bytes);
    let request = VNRecognizeTextRequest::new();
    request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
    request.setUsesLanguageCorrection(true);
    let langs = NSArray::from_retained_slice(&[
        NSString::from_str("zh-Hans"),
        NSString::from_str("zh-Hant"),
        NSString::from_str("en-US"),
    ]);
    request.setRecognitionLanguages(&langs);

    let options = NSDictionary::new();
    let handler =
        VNImageRequestHandler::initWithData_options(VNImageRequestHandler::alloc(), &data, &options);
    let requests: objc2::rc::Retained<NSArray<VNRequest>> =
        NSArray::from_retained_slice(&[request.clone().into_super().into_super()]);
    handler
        .performRequests_error(&requests)
        .map_err(|err| AppError::Runtime(format!("Vision OCR failed: {err}")))?;

    let mut lines = Vec::new();
    if let Some(observations) = request.results() {
        for obs in observations.iter() {
            let candidates = obs.topCandidates(1);
            if let Some(first) = candidates.firstObject() {
                let text = first.string().to_string();
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    lines.push(trimmed.to_string());
                }
            }
        }
    }

    Ok(OcrResult {
        text: lines.join("\n"),
        warning: None,
    })
}

#[cfg(target_os = "windows")]
pub fn recognize_image_bytes(bytes: &[u8]) -> AppResult<OcrResult> {
    use crate::error::AppError;
    use windows::core::HSTRING;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::BitmapDecoder;
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

    if bytes.is_empty() {
        return Err(AppError::InvalidInput("Empty image data".into()));
    }

    let map_err = |err: windows::core::Error| AppError::Runtime(format!("Windows OCR failed: {err}"));

    let stream = InMemoryRandomAccessStream::new().map_err(map_err)?;
    let output = stream.GetOutputStreamAt(0).map_err(map_err)?;
    let writer = DataWriter::CreateDataWriter(&output).map_err(map_err)?;
    writer.WriteBytes(bytes).map_err(map_err)?;
    writer.StoreAsync().map_err(map_err)?.join().map_err(map_err)?;
    writer.FlushAsync().map_err(map_err)?.join().map_err(map_err)?;
    let _ = writer.DetachStream();
    stream.Seek(0).map_err(map_err)?;

    let decoder = BitmapDecoder::CreateAsync(&stream)
        .map_err(map_err)?
        .join()
        .map_err(map_err)?;
    let bitmap = decoder
        .GetSoftwareBitmapAsync()
        .map_err(map_err)?
        .join()
        .map_err(map_err)?;

    let mut warning = None;
    let engine = match Language::CreateLanguage(&HSTRING::from("zh-Hans-CN"))
        .ok()
        .filter(|lang| OcrEngine::IsLanguageSupported(lang).unwrap_or(false))
        .and_then(|lang| OcrEngine::TryCreateFromLanguage(&lang).ok())
    {
        Some(zh_engine) => zh_engine,
        None => {
            warning = Some("OCR_ZH_PACK_MISSING".to_string());
            OcrEngine::TryCreateFromUserProfileLanguages().map_err(map_err)?
        }
    };

    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(map_err)?
        .join()
        .map_err(map_err)?;
    let ocr_lines = result.Lines().map_err(map_err)?;
    let mut lines = Vec::new();
    for line in ocr_lines {
        if let Ok(text) = line.Text() {
            let s = text.to_string();
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                lines.push(trimmed.to_string());
            }
        }
    }

    Ok(OcrResult {
        text: lines.join("\n"),
        warning,
    })
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn recognize_image_bytes(_bytes: &[u8]) -> AppResult<OcrResult> {
    Err(crate::error::AppError::Runtime(
        "Native OCR is not available on this platform".into(),
    ))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn vision_ocr_rejects_empty_and_handles_minimal_png() {
        assert!(recognize_image_bytes(&[]).is_err());
        // 8x8 solid white PNG (Vision requires each dimension > 2 pixels)
        let png: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x08, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x4B, 0x6D, 0x29, 0xDC, 0x00, 0x00, 0x00, 0x0F, 0x49, 0x44, 0x41, 0x54, 0x78,
            0x9C, 0x63, 0xF8, 0x8F, 0x03, 0x30, 0x0C, 0x2D, 0x09, 0x00, 0xBA, 0x1E, 0xBF, 0x41,
            0x30, 0x93, 0x0A, 0xFC, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42,
            0x60, 0x82,
        ];
        let res = recognize_image_bytes(png).unwrap();
        assert!(res.text.is_empty());
        assert!(res.warning.is_none());
    }
}
