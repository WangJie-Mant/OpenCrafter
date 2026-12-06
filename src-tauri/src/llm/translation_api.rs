use super::{client, request_error, response_json};
use reqwest::header::HeaderValue;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fmt::Write,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Url;
use uuid::Uuid;

// Youdao's maximum and Google's recommended request size.
const BATCH_SIZE: usize = 5000;

fn translate_batches(
    segments: &[&str],
    max_entries: usize,
    mut send: impl FnMut(&[&str]) -> Result<Vec<String>, String>,
) -> Result<Vec<String>, String> {
    let mut output = vec![String::new(); segments.len()];
    let mut batch = Vec::new();
    let mut positions = Vec::new();
    let mut units = 0;
    let mut flush = |batch: &mut Vec<&str>, positions: &mut Vec<(usize, bool)>| {
        let translated = send(batch)?;
        if translated.len() != batch.len() || translated.iter().any(|text| text.trim().is_empty()) {
            return Err(
                "The translation response is missing one or more document segments.".into(),
            );
        }
        for ((index, separate), text) in positions.drain(..).zip(translated) {
            if separate {
                output[index].push(' ');
            }
            output[index].push_str(text.trim());
        }
        batch.clear();
        Ok::<_, String>(())
    };

    for (index, segment) in segments.iter().enumerate() {
        let mut remaining = segment.trim();
        let mut separate = false;
        while !remaining.is_empty() {
            let (part, rest) = split_segment(remaining);
            let part_units = part.encode_utf16().count();
            if batch.len() == max_entries || units + part_units > BATCH_SIZE {
                flush(&mut batch, &mut positions)?;
                units = 0;
            }
            batch.push(part);
            positions.push((index, separate));
            units += part_units;
            remaining = rest.trim_start();
            separate = remaining.len() != rest.len();
        }
    }
    if !batch.is_empty() {
        flush(&mut batch, &mut positions)?;
    }
    Ok(output)
}

fn split_segment(text: &str) -> (&str, &str) {
    let mut units = 0;
    let mut last_space = None;
    for (index, ch) in text.char_indices() {
        units += ch.len_utf16();
        if units > BATCH_SIZE {
            return text.split_at(last_space.unwrap_or(index));
        }
        if ch.is_whitespace() {
            last_space = Some(index);
        }
    }
    (text, "")
}

#[derive(Deserialize)]
struct GoogleResponse {
    data: GoogleData,
}

#[derive(Deserialize)]
struct GoogleData {
    translations: Vec<GoogleTranslation>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleTranslation {
    translated_text: String,
}

pub(super) fn google(endpoint: &Url, secret: &[u8], input: &[&str]) -> Result<Vec<String>, String> {
    let mut api_key =
        HeaderValue::from_bytes(secret).map_err(|_| "The saved API key is invalid.")?;
    api_key.set_sensitive(true);
    let client = client(endpoint)?;
    translate_batches(input, 128, |batch| {
        let response = client
            .post(endpoint.clone())
            .header("x-goog-api-key", api_key.clone())
            .json(&serde_json::json!({
                "q": batch,
                "source": "en",
                "target": "zh-CN",
                "format": "text"
            }))
            .send()
            .map_err(request_error)?;
        let body: GoogleResponse =
            response_json(response, Some(secret)).map_err(|e| e.to_string())?;
        Ok(body
            .data
            .translations
            .into_iter()
            .map(|entry| entry.translated_text)
            .collect())
    })
}

#[derive(Deserialize)]
#[serde(untagged)]
enum YoudaoCode {
    Number(u32),
    Text(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct YoudaoResponse {
    error_code: YoudaoCode,
    #[serde(default)]
    error_index: Vec<usize>,
    #[serde(default)]
    translate_results: Vec<YoudaoTranslation>,
}

#[derive(Deserialize)]
struct YoudaoTranslation {
    query: String,
    translation: String,
}

fn youdao_signature(app_id: &str, secret: &[u8], text: &str, salt: &str, time: &str) -> String {
    let size = text.chars().count();
    let mut hash = Sha256::new();
    hash.update(app_id);
    if size > 20 {
        let head: String = text.chars().take(10).collect();
        let tail = text.char_indices().nth(size - 10).expect("nonempty tail").0;
        hash.update(head);
        hash.update(size.to_string());
        hash.update(&text[tail..]);
    } else {
        hash.update(text);
    }
    hash.update(salt);
    hash.update(time);
    hash.update(secret);
    let mut signature = String::with_capacity(64);
    for byte in hash.finalize() {
        write!(signature, "{byte:02x}").expect("writing to a string cannot fail");
    }
    signature
}

impl YoudaoResponse {
    fn translations(self, batch: &[&str]) -> Result<Vec<String>, String> {
        let code = match self.error_code {
            YoudaoCode::Number(value) => value,
            YoudaoCode::Text(text) => text.parse().map_err(|_| "Invalid Youdao error code.")?,
        };
        if code != 0 {
            let message = match code {
                108 => "Check the application ID.",
                110 => "Bind the batch translation service to your application.",
                202 => "Check the application ID and application secret.",
                205 => "Check that the application platform is set to API.",
                206 => "Check the system clock.",
                401 => "Check your account balance.",
                411 | 412 => "The request was rate-limited.",
                _ => "The service rejected the translation request.",
            };
            return Err(format!("Error {code}. {message}"));
        }
        if !self.error_index.is_empty()
            || self.translate_results.len() != batch.len()
            || self
                .translate_results
                .iter()
                .zip(batch)
                .any(|(entry, original)| entry.query != *original)
        {
            return Err(
                "The batch response does not match the requested document segments.".into(),
            );
        }
        Ok(self
            .translate_results
            .into_iter()
            .map(|entry| entry.translation)
            .collect())
    }
}

pub(super) fn youdao(
    endpoint: &Url,
    app_id: &str,
    secret: &[u8],
    input: &[&str],
) -> Result<Vec<String>, String> {
    let client = client(endpoint)?;
    translate_batches(input, 50, |batch| {
        let salt = Uuid::new_v4().to_string();
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "Check the system clock before signing the request.")?
            .as_secs()
            .to_string();
        let sign = youdao_signature(app_id, secret, &batch.concat(), &salt, &time);
        let mut form = vec![
            ("from", "en"),
            ("to", "zh-CHS"),
            ("appKey", app_id),
            ("signType", "v3"),
            ("salt", &salt),
            ("curtime", &time),
            ("sign", &sign),
        ];
        form.extend(batch.iter().map(|&text| ("q", text)));
        let response = client
            .post(endpoint.clone())
            .form(&form)
            .send()
            .map_err(request_error)?;
        let body: YoudaoResponse =
            response_json(response, Some(secret)).map_err(|e| e.to_string())?;
        body.translations(batch)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn youdao_signature_hashes_the_truncated_utf8_input() {
        assert_eq!(
            youdao_signature(
                "app",
                b"secret",
                "abcdefghij中间片段0123456789",
                "salt",
                "1700000000"
            ),
            "5240d50138aab46b9afaf3d50b63ac976d3e77371835893419136df6c7086cb9"
        );
    }

    #[test]
    fn batches_keep_input_order_and_split_oversized_segments_at_word_boundaries() {
        let long = "🙂 ".repeat(2000).trim_end().to_owned();
        let input = ["Title", &long, "After"];
        let mut count = 0;
        let output = translate_batches(&input, 2, |batch| {
            count += 1;
            assert!(batch.len() <= 2);
            assert!(
                batch
                    .iter()
                    .map(|item| item.encode_utf16().count())
                    .sum::<usize>()
                    <= BATCH_SIZE
            );
            Ok(batch.iter().map(|item| (*item).to_owned()).collect())
        })
        .unwrap();
        assert!(count > 1);
        assert_eq!(output, input);
    }
}
