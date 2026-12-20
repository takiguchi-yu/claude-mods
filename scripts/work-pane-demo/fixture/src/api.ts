export function getOrders() {
  return db.query("select * from orders")
}
