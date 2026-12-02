/**
 * The shop's one page: a signed-in customer's orders ("My orders"), or the
 * stand-in sign-in for someone who isn't signed in. It reads the shop's own
 * data directly (lib/orders.ts), as your app reads its database.
 */
import { ordersOf } from "@/lib/orders";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { readonly searchParams: Promise<{ error?: string }> }) {
  const session = await getSession();
  if (session === null) {
    const { error } = await searchParams;
    return (
      <main>
        <h1>Order desk</h1>
        <p>Sign in to see your orders. Try dana@example.com or sam@example.com.</p>
        <form method="post" action="/sign-in">
          <label>
            Email <input name="email" type="email" required />
          </label>{" "}
          <button type="submit">Sign in</button>
        </form>
        {error === "email" && <p role="alert">That doesn't read as an email address.</p>}
      </main>
    );
  }

  const orders = ordersOf(session.email);
  return (
    <main>
      <h1>My orders</h1>
      <form method="post" action="/sign-out">
        Signed in as {session.email}. <button type="submit">Sign out</button>
      </form>
      {orders.length === 0 ? (
        <p>No orders yet.</p>
      ) : (
        <ul aria-label="My orders">
          {orders.map((order) => (
            <li key={order.id}>
              <strong>Order {order.id}</strong>: {order.status}
              {order.trackingNumber !== null && `, ${order.carrier ?? ""} ${order.trackingNumber}`}
              {order.returnBy !== null && `, returnable until ${order.returnBy}`}
              <ul>
                {order.items.map((item) => (
                  <li key={item.name}>
                    {item.quantity} × {item.name}
                    {item.finalSale && " (final sale)"}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
