import type { Metadata } from "next";
import { fetchGoogleReviews } from "@/lib/google-places";
import { PACLanding } from "./PACLanding";

export const metadata: Metadata = {
  title: "Installation Pompe à Chaleur | Devis Gratuit 48h — Greenter",
  description: "Installation de pompe à chaleur en Seine-et-Marne par une entreprise certifiée RGE. Visite technique gratuite, devis sous 48h.",
  robots: { index: false, follow: false },
};

export default async function PACLandingPage() {
  const reviewsData = await fetchGoogleReviews();
  return (
    <PACLanding
      rating={reviewsData.rating}
      reviewCount={reviewsData.reviewCount}
    />
  );
}
