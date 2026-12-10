"use client";

import { useEffect, useState } from "react";
import { listedStorePriceEur } from "@/lib/scheduledStorePrices";

const eur = new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" });

/**
 * First paint uses the scheduled Sofia price, so the HTML is already €3
 * after 1 Nov 2026. An open tab rechecks once a minute when a later gate opens.
 */
export function StoreItemPrice({ name, catalogPrice }: { name: string; catalogPrice: number }) {
  const [price, setPrice] = useState(() => listedStorePriceEur(name, catalogPrice));
  useEffect(() => {
    const sync = () => setPrice(listedStorePriceEur(name, catalogPrice));
    sync();
    const intervalId = window.setInterval(sync, 60_000);
    return () => window.clearInterval(intervalId);
  }, [name, catalogPrice]);
  return <>{eur.format(price)}</>;
}
