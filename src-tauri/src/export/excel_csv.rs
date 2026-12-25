//! Product import/export helpers (Phase 4 builds the full CSV/XLSX flow on top).

use std::sync::OnceLock;

use regex::Regex;

use crate::models::VariantInput;

fn paren_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"(?i)^(.+?)\s*\(\s*(?:rs\.?|inr|₹)?\s*([0-9]+(?:\.[0-9]+)?)\s*\)$").unwrap()
    })
}

fn kv_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"(?i)^(.+?)\s*(?::|=|\s-\s|\s@\s|\s*(?:rs\.?|inr|₹)\s*)\s*([0-9]+(?:\.[0-9]+)?)$").unwrap()
    })
}

fn split_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"[,;\n\r|]|\s+/\s+").unwrap())
}

/// Port of `ProductImportExportService.parseVariantsString`. Accepts e.g.
/// `Regular:199, Medium:299`, `Half - 60 / Full - 120`, `Regular (199)`,
/// `Classic, Butter` (uses `default_price`) or a JSON array.
pub fn parse_variants(raw: &str, default_price: f64) -> Vec<VariantInput> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return vec![];
    }
    let mk = |name: &str, price: f64| VariantInput { name: name.to_string(), price, ..Default::default() };

    if trimmed.starts_with('[') {
        if let Ok(serde_json::Value::Array(items)) = serde_json::from_str::<serde_json::Value>(trimmed) {
            let out: Vec<_> = items
                .iter()
                .filter_map(|it| match it {
                    serde_json::Value::String(s) if !s.trim().is_empty() => Some(mk(s.trim(), default_price)),
                    serde_json::Value::Object(o) => {
                        let name = ["name", "title", "variant"]
                            .iter()
                            .find_map(|k| o.get(*k).and_then(|v| v.as_str()))
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        let price = o.get("price").and_then(|v| v.as_f64()).unwrap_or(default_price);
                        (!name.is_empty()).then(|| mk(&name, price))
                    }
                    _ => None,
                })
                .collect();
            if !out.is_empty() {
                return out;
            }
        }
    }

    let mut out: Vec<VariantInput> = vec![];
    for token in split_re().split(trimmed) {
        let token = token.trim();
        if token.is_empty() {
            continue;
        }
        let (mut name, price) = if let Some(c) = paren_re().captures(token) {
            (c[1].trim().to_string(), c[2].parse().unwrap_or(default_price))
        } else if let Some(c) = kv_re().captures(token) {
            (c[1].trim().to_string(), c[2].parse().unwrap_or(default_price))
        } else {
            (token.to_string(), default_price)
        };
        name = name.trim_matches(|c: char| c == '"' || c == '\'' || c == ':' || c == '-' || c.is_whitespace()).to_string();
        if name.is_empty() || out.iter().any(|v| v.name.eq_ignore_ascii_case(&name)) {
            continue;
        }
        out.push(mk(&name, price));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(v: Vec<VariantInput>) -> Vec<(String, f64)> {
        v.into_iter().map(|v| (v.name, v.price)).collect()
    }

    #[test]
    fn parses_common_formats() {
        assert_eq!(pairs(parse_variants("Regular:199, Medium:299", 0.0)), vec![("Regular".into(), 199.0), ("Medium".into(), 299.0)]);
        assert_eq!(pairs(parse_variants("Half - 60 / Full - 120", 0.0)), vec![("Half".into(), 60.0), ("Full".into(), 120.0)]);
        assert_eq!(pairs(parse_variants("Regular (Rs. 199) | Large (299)", 0.0)), vec![("Regular".into(), 199.0), ("Large".into(), 299.0)]);
        assert_eq!(pairs(parse_variants("Classic, Butter", 50.0)), vec![("Classic".into(), 50.0), ("Butter".into(), 50.0)]);
        assert_eq!(pairs(parse_variants("Steamed (6 Pcs):100", 0.0)), vec![("Steamed (6 Pcs)".into(), 100.0)]);
        assert_eq!(pairs(parse_variants("Small Rs 50", 0.0)), vec![("Small".into(), 50.0)]);
        assert_eq!(pairs(parse_variants(r#"[{"name":"Half","price":60},"Full"]"#, 110.0)), vec![("Half".into(), 60.0), ("Full".into(), 110.0)]);
    }
}
