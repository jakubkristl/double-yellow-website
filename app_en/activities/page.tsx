import ActivitiesEventsBooking from "@/components/ActivitiesEventsBooking";
import ActivitiesViewEn from "@/components/ActivitiesViewEn";

export const revalidate = 60;

export default function ActivitiesPage() {
  return <ActivitiesViewEn sessions={<ActivitiesEventsBooking locale="en" />} />;
}
