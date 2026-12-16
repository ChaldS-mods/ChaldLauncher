//! Removes personal data from a crash report before it leaves the computer.

/// Hides the user name in home paths, e-mails and anything that looks like a token.
pub fn scrub(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut word = String::new();
    let mut hide_next = false;
    for c in text.chars().take(max).chain(std::iter::once('\n')) {
        if c.is_alphanumeric() || "_-.@+=".contains(c) {
            word.push(c);
            continue;
        }
        if !word.is_empty() {
            let user_dir = ["/home/", "/Users/", "\\Users\\", "/data/user/"].iter().any(|p| out.ends_with(p));
            let secret = word.len() >= 32 && word.chars().any(|c| c.is_ascii_digit());
            if user_dir {
                out.push_str("<user>");
            } else if hide_next || secret || (word.contains('@') && word.contains('.')) {
                out.push_str("<hidden>");
            } else {
                out.push_str(&word);
            }
            hide_next = word.eq_ignore_ascii_case("bearer") || (word.to_ascii_lowercase().ends_with("token=") );
            word.clear();
        }
        out.push(c);
    }
    out.pop();
    out
}

#[cfg(test)]
mod tests {
    use super::scrub;

    #[test]
    fn hides_personal_data() {
        let out = scrub("at /home/ivan/x.js C:\\Users\\Petya\\a Bearer abc123 a@b.ru eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig", 1000);
        for bad in ["ivan", "Petya", "abc123", "a@b.ru", "eyJ"] {
            assert!(!out.contains(bad), "{out}");
        }
        assert!(out.contains("/home/<user>/x.js"));
    }
}
