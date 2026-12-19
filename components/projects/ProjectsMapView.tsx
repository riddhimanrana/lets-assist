"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  APIProvider,
  Map,
  AdvancedMarker,
  useApiLoadingStatus,
  useMap,
  ColorScheme,
} from "@vis.gl/react-google-maps";
import { LocateFixed, MapPin } from "lucide-react";
import { useTheme } from "@/components/theme/theme-provider";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { ProjectMapInfoWindow } from "./map/ProjectMapInfoWindow";
import {
  METERS_PER_MILE,
  projectPins,
  pinsWithinRadius,
  type MapPoint,
  type ProjectPin,
} from "./map/project-locations";
import type { DiscoveredProject } from "./project-view/types";

interface ProjectsMapViewProps {
  className?: string;
  projects?: DiscoveredProject[];
  onShowList?: () => void;
}

function MapFallback({
  message,
  onShowList,
}: {
  message: string;
  onShowList?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-5">
      <p role="status" className="text-muted-foreground text-sm">
        {message}
      </p>
      {onShowList && (
        <Button variant="outline" onClick={onShowList}>
          View as list
        </Button>
      )}
    </div>
  );
}

/** Mount inside the map so camera and circle updates use the registered instance. */
function MapViewport({
  pins,
  origin,
  miles,
}: {
  pins: ProjectPin[];
  origin: MapPoint | null;
  miles: number;
}) {
  const map = useMap();
  const previous = useRef<{ map: typeof map; positions: string } | null>(null);
  useEffect(() => {
    if (!map) return;
    if (origin) {
      const circle = new google.maps.Circle({
        center: origin,
        radius: miles * METERS_PER_MILE,
        strokeColor: "#2563EB",
        strokeOpacity: 0.6,
        strokeWeight: 1,
        fillColor: "#2563EB",
        fillOpacity: 0.08,
        clickable: false,
        map,
      });
      const bounds = circle.getBounds();
      if (bounds) map.fitBounds(bounds, 16);
      return () => circle.setMap(null);
    }
  }, [map, origin, miles]);
  useEffect(() => {
    if (!map || origin || !pins.length) {
      previous.current = null;
      return;
    }
    // A minute tick or a change in sort order should not undo a manual pan.
    const positions = pins
      .map(({ position }) => position.lat + "," + position.lng)
      .sort()
      .join("|");
    if (
      previous.current?.map === map &&
      previous.current.positions === positions
    )
      return;
    previous.current = { map, positions };
    const bounds = new google.maps.LatLngBounds();
    for (const pin of pins) bounds.extend(pin.position);
    if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
      map.moveCamera({ center: pins[0].position, zoom: 13 });
    } else {
      map.fitBounds(bounds, 48);
    }
  }, [map, origin, pins]);
  return null;
}

function MapContent({
  projects,
  onShowList,
}: {
  projects: DiscoveredProject[];
  onShowList?: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const status = useApiLoadingStatus();
  const [origin, setOrigin] = useState<MapPoint | null>(null);
  const [miles, setMiles] = useState(25);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const request = useRef(0);
  const sliderId = useId();
  const pins = useMemo(() => projectPins(projects), [projects]);
  const visible = useMemo(
    () => pinsWithinRadius(pins, origin, miles),
    [pins, origin, miles],
  );
  const selected = visible.find((pin) => pin.project.id === selectedId);
  const hidden = projects.length - pins.length;

  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  function locate() {
    if (locating) return;
    if (!navigator.geolocation) {
      setLocationError(
        "Location is unavailable on this device. You can still browse all pins.",
      );
      return;
    }
    const id = ++request.current;
    setLocationError("");
    setLocating(true);
    const fail = () => {
      if (id !== request.current) return;
      setLocating(false);
      setLocationError(
        "We couldn’t get your location. All pins are still visible.",
      );
    };
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (id !== request.current) return;
          setOrigin({ lat: coords.latitude, lng: coords.longitude });
          setSelectedId(null);
          setLocating(false);
        },
        fail,
        { timeout: 10_000, maximumAge: 60_000 },
      );
    } catch {
      fail();
    }
  }

  if (status === "FAILED" || status === "AUTH_FAILURE") {
    return (
      <MapFallback
        message="The map could not load. Your project list is still available."
        onShowList={onShowList}
      />
    );
  }
  if (!pins.length) {
    return (
      <MapFallback
        message="These projects have no map pins. View the list for location details."
        onShowList={onShowList}
      />
    );
  }
  if (status !== "LOADED")
    return (
      <p
        role="status"
        className="text-muted-foreground flex min-h-48 items-center justify-center gap-2 text-sm"
      >
        <Spinner />
        Loading map…
      </p>
    );
  return (
    <>
      <div className="grid gap-2 border-b p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="text-sm font-medium">
            {visible.length} {visible.length === 1 ? "project" : "projects"}{" "}
            {origin ? `within ${miles} mi` : "on the map"}
          </p>
          {origin ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setOrigin(null);
                setSelectedId(null);
              }}
            >
              Show all pins
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={locating}
              onClick={locate}
            >
              {locating ? (
                <Spinner />
              ) : (
                <LocateFixed data-icon="inline-start" />
              )}
              {locating ? "Finding location…" : "Use my location"}
            </Button>
          )}
        </div>
        {origin && (
          <div className="flex items-center gap-3 text-sm">
            <label htmlFor={sliderId}>Radius</label>
            <input
              type="range"
              id={sliderId}
              min={1}
              max={100}
              value={miles}
              aria-valuetext={`${miles} miles`}
              onChange={(event) => {
                setMiles(Number(event.target.value));
                setSelectedId(null);
              }}
              className="accent-primary h-9 min-w-0 flex-1 cursor-pointer"
            />
            <span className="tabular-nums">{miles} mi</span>
          </div>
        )}
        {locationError && (
          <p role="alert" className="text-sm">
            {locationError}
          </p>
        )}
        {hidden > 0 && (
          <p className="text-muted-foreground text-sm">
            {hidden} {hidden === 1 ? "project has" : "projects have"} no map
            pin.{" "}
            {onShowList && (
              <button
                type="button"
                onClick={onShowList}
                className="text-foreground cursor-pointer underline underline-offset-4"
              >
                See all in list view
              </button>
            )}
          </p>
        )}
      </div>
      <div className="h-80 sm:h-112 lg:h-[min(60vh,36rem)]">
        <Map
          mapId="e54dd2f307297bcd"
          defaultZoom={10}
          defaultCenter={pins[0].position}
          gestureHandling="cooperative"
          fullscreenControl={false}
          streetViewControl={false}
          mapTypeControl={false}
          colorScheme={
            resolvedTheme === "dark" ? ColorScheme.DARK : ColorScheme.LIGHT
          }
        >
          <MapViewport pins={pins} origin={origin} miles={miles} />
          {origin && (
            <AdvancedMarker position={origin} title="Your location">
              <div className="size-4 rounded-full border-2 border-white bg-blue-500 shadow" />
            </AdvancedMarker>
          )}
          {visible.map(({ project, position }) => (
            <AdvancedMarker
              key={project.id}
              position={position}
              title={project.title}
              onClick={() => setSelectedId(project.id)}
            >
              <span
                className={cn(
                  "bg-primary text-primary-foreground grid size-9 place-items-center rounded-full border-2 border-white shadow-md",
                  selected?.project.id === project.id &&
                    "ring-primary ring-4 ring-offset-1",
                )}
              >
                <MapPin className="size-5" />
              </span>
            </AdvancedMarker>
          ))}
        </Map>
      </div>
      {selected && (
        <ProjectMapInfoWindow
          project={selected.project}
          onClose={() => setSelectedId(null)}
        />
      )}
    </>
  );
}

export function ProjectsMapView({
  projects,
  onShowList,
  className,
}: ProjectsMapViewProps) {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  return (
    <div className={cn("w-full overflow-hidden rounded-xl border", className)}>
      {!apiKey ? (
        <MapFallback
          message="Map view is unavailable. Use list view to browse projects."
          onShowList={onShowList}
        />
      ) : (
        <APIProvider apiKey={apiKey}>
          <MapContent projects={projects ?? []} onShowList={onShowList} />
        </APIProvider>
      )}
    </div>
  );
}
