import ClubSessions from "@/components/ClubSessions";
import EventsFacilitySchedule from "@/components/EventsFacilitySchedule";
import { EVENT_CALENDAR_ID } from "@/lib/booking";

type Locale = "bg" | "en";

/** Mini squash / Social squash list and BookingGood events calendar on one page. */
export default function ActivitiesEventsBooking({ locale }: { locale: Locale }) {
  return (
    <>
      <ClubSessions locale={locale} mode="activities" />
      <div id={EVENT_CALENDAR_ID} className="event-calendar">
        <EventsFacilitySchedule />
      </div>
    </>
  );
}