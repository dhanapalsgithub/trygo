import React from "react";

import { useAuth } from "@/src/auth";
import { AdminHome } from "@/src/screens/AdminHome";
import { DriverHome } from "@/src/screens/DriverHome";
import { ShipperHome } from "@/src/screens/ShipperHome";
import { Loading } from "@/src/ui";

export default function Home() {
  const { user } = useAuth();
  if (!user) return <Loading />;
  if (user.role === "ADMIN") return <AdminHome />;
  if (user.role === "DRIVER") return <DriverHome />;
  return <ShipperHome />;
}
