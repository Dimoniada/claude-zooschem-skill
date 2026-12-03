pub struct Circle {
    pub r: f64,
}

pub trait Shape {
    fn area(&self) -> f64;
}

impl Shape for Circle {
    fn area(&self) -> f64 {
        let s = "fn fake() {";
        3.14 * self.r * self.r
    }
}

impl<'a> Circle {
    pub fn new(r: f64) -> Self { Circle { r } }
    pub(crate) async fn grow<'b>(&'b mut self, k: f64) { self.r *= k; }
}

fn helper(c: char) -> bool { c == '{' }
