import ActivitiesEventsBooking from "@/components/ActivitiesEventsBooking";
import ActivitiesView from "@/components/ActivitiesView";

export const revalidate = 60;

export default function ActivitiesPage() {
  return <ActivitiesView sessions={<ActivitiesEventsBooking locale="bg" />} />;
}
