"use client";
import { safeConsole } from "@/lib/safe-console";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  APIProvider,
  Map,
  AdvancedMarker,
  useApiIsLoaded,
  ColorScheme,
  RenderingType,
} from "@vis.gl/react-google-maps";
import { useTheme } from "@/components/theme/theme-provider";
import { Button } from "@/components/ui/button";
import { Loader2, AlertCircle, Sliders } from "lucide-react";
import { discovery } from "@/lib/i18n/discovery";
import { discoveryMap } from "@/lib/i18n/discovery-map";
import type { Locale } from "@/lib/i18n/locale";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { Project } from "@/types";
import { getProjectStatus } from "@/utils/project";

// Map container styles
const mapContainerStyle = {
  width: "100%",
  height: "100%",
};

// Default map center (San Francisco Bay Area)
const defaultCenter = {
  lat: 37.77,
  lng: -122.41,
};

// Map ID for styling
const mapId = "e54dd2f307297bcd";

// Default radius for filtering projects (25 miles in meters)
const DEFAULT_RADIUS_MILES = 25;
const MAX_RADIUS_MILES = 100;
const MIN_RADIUS_MILES = 1;

import { ProjectMapInfoWindow } from "./map/ProjectMapInfoWindow";
import type { ProjectWithAvailability } from "./map/types";

interface ProjectsMapViewProps {
  locale?: Locale;
  className?: string;
  initialProjects?: ProjectWithAvailability[];
  projects?: ProjectWithAvailability[];
}

function MapContent({
  locale = "en",
  initialProjects,
  projects: externalProjects,
}: ProjectsMapViewProps) {
  const copy = discoveryMap[locale];
  const { resolvedTheme } = useTheme();
  const [userLocation, setUserLocation] =
    useState<google.maps.LatLngLiteral | null>(null);
  const [radiusMiles, setRadiusMiles] = useState(DEFAULT_RADIUS_MILES);
  const [showRadiusControl, setShowRadiusControl] = useState(false);
  const [fetchedProjects, setFetchedProjects] = useState<
    ProjectWithAvailability[]
  >([]);
  const projects = externalProjects ?? initialProjects ?? fetchedProjects;
  const [filteredProjects, setFilteredProjects] = useState<
    ProjectWithAvailability[]
  >([]);
  const [selectedProject, setSelectedProject] =
    useState<ProjectWithAvailability | null>(null);
  const [isLoading, setIsLoading] = useState(
    !initialProjects && !externalProjects,
  );
  const [hasError, setHasError] = useState(false);
  const mapRef = useRef<google.maps.Map | null>(null);
  const circleRef = useRef<google.maps.Circle | null>(null);
  const isLoaded = useApiIsLoaded();
  const initialLoadRef = useRef(true);
  // Add ref to track if component is mounted
  const isMountedRef = useRef(false);

  // Convert current radius to meters
  const radiusMeters = radiusMiles * 1609.34;

  // Define the map color scheme based on theme
  const mapColorScheme =
    resolvedTheme === "dark" ? ColorScheme.DARK : ColorScheme.LIGHT;

  // Get project marker position
  const getProjectPosition = (
    project: Project,
  ): google.maps.LatLngLiteral | null => {
    try {
      if (project.location_data?.coordinates) {
        return {
          lat: project.location_data.coordinates.latitude,
          lng: project.location_data.coordinates.longitude,
        };
      }
    } catch (e) {
      safeConsole.error("Error getting project position:", e);
    }
    return null;
  };

  // Calculate distance between two points in kilometers
  const calculateDistance = (
    point1: google.maps.LatLngLiteral,
    point2: google.maps.LatLngLiteral,
  ): number => {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = (point1.lat * Math.PI) / 180;
    const φ2 = (point2.lat * Math.PI) / 180;
    const Δφ = ((point2.lat - point1.lat) * Math.PI) / 180;
    const Δλ = ((point2.lng - point1.lng) * Math.PI) / 180;

    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c; // Distance in meters
  };

  // Filter projects by distance AND exclude past events
  const filterProjectsByDistance = useCallback(() => {
    if (!userLocation) {
      // Even without location, filter out completed events
      const upcomingProjects = projects.filter((project) => {
        const projectStatus = getProjectStatus(project);
        return projectStatus === "upcoming" || projectStatus === "in-progress";
      });
      setFilteredProjects(upcomingProjects);
      return;
    }

    const filtered = projects.filter((project) => {
      const position = getProjectPosition(project);
      if (!position) return false;

      const distance = calculateDistance(userLocation, position);

      // Also check if project is actually upcoming/in-progress based on dates
      const projectStatus = getProjectStatus(project);
      const isActuallyUpcoming =
        projectStatus === "upcoming" || projectStatus === "in-progress";

      return distance <= radiusMeters && isActuallyUpcoming;
    });

    setFilteredProjects(filtered);
  }, [userLocation, projects, radiusMeters]);

  // Fetch projects from API
  const fetchProjects = useCallback(async () => {
    try {
      setIsLoading(true);
      setHasError(false);

      const response = await fetch("/api/projects");
      if (!response.ok) {
        throw new Error(`Error fetching projects: ${response.status}`);
      }

      const data = (await response.json()) as ProjectWithAvailability[];
      setFetchedProjects(data);
    } catch (err) {
      safeConsole.error("Error fetching projects:", err);
      setHasError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Get user's current location
  const getUserLocation = useCallback(() => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const userPos = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          setUserLocation(userPos);

          // Only pan to location when explicitly requested via the button
          if (mapRef.current) {
            mapRef.current.panTo(userPos);
            setTimeout(() => {
              if (mapRef.current) {
                mapRef.current.setZoom(13);
              }
            }, 300);
          }
        },
        (error) => {
          safeConsole.error("Error getting location:", error);
          let errorMessage = copy.locationError;

          // Provide specific error messages
          switch (error.code) {
            case error.PERMISSION_DENIED:
              errorMessage = copy.denied;
              break;
            case error.POSITION_UNAVAILABLE:
              errorMessage = copy.unavailable;
              break;
            case error.TIMEOUT:
              errorMessage = copy.timeout;
              break;
          }

          alert(errorMessage);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
      );
    } else {
      safeConsole.error("Geolocation is not supported by this browser");
      alert(copy.unsupported);
    }
  }, [copy]);

  // Auto-locate user on initial component mount
  useEffect(() => {
    // Only run this once when component mounts
    if (initialLoadRef.current && isLoaded) {
      initialLoadRef.current = false;
      getUserLocation();
    }
  }, [getUserLocation, isLoaded]);

  // Initial data fetch
  useEffect(() => {
    if (!initialProjects && !externalProjects) {
      fetchProjects();
    }
  }, [fetchProjects, initialProjects, externalProjects]);

  // Apply distance filter when user location or projects change
  useEffect(() => {
    filterProjectsByDistance();
  }, [userLocation, projects, filterProjectsByDistance]);

  // Draw radius circle on map
  useEffect(() => {
    if (mapRef.current && userLocation) {
      // Remove previous circle if exists
      if (circleRef.current) {
        circleRef.current.setMap(null);
      }

      // Create new circle
      circleRef.current = new google.maps.Circle({
        center: userLocation,
        radius: radiusMeters,
        strokeColor: "#3B82F6",
        strokeOpacity: 0.6,
        strokeWeight: 1,
        fillColor: "#3B82F6",
        fillOpacity: 0.1,
        map: mapRef.current,
      });
    }
  }, [userLocation, radiusMeters]);

  // Handle map render - make sure we store the map reference properly
  const handleMapLoad = useCallback((map: google.maps.Map) => {
    mapRef.current = map;

    // Restore previous map state if available
    const savedState = sessionStorage.getItem("mapState");
    if (savedState) {
      try {
        const { center, zoom } = JSON.parse(savedState);
        map.setCenter(center);
        map.setZoom(zoom);
      } catch (e) {
        safeConsole.error("Error restoring map state:", e);
      }
    }
  }, []);

  // Filter projects that have valid coordinates
  const projectsWithCoordinates = filteredProjects.filter(
    (project) => getProjectPosition(project) !== null,
  );

  // Update the initial load effect
  useEffect(() => {
    if (!isMountedRef.current) {
      isMountedRef.current = true;
      if (isLoaded) {
        getUserLocation();
      }
    }
  }, [getUserLocation, isLoaded]);

  // Keep the map reference when switching views
  useEffect(() => {
    return () => {
      if (mapRef.current) {
        // Store the last map position and zoom in sessionStorage
        const center = mapRef.current.getCenter();
        const zoom = mapRef.current.getZoom();
        if (center && zoom) {
          sessionStorage.setItem(
            "mapState",
            JSON.stringify({
              center: { lat: center.lat(), lng: center.lng() },
              zoom,
            }),
          );
        }
      }
    };
  }, []);

  if (!isLoaded) {
    return (
      <div className="w-full h-full rounded-md flex items-center justify-center bg-muted">
        <div className="flex flex-col items-center justify-center">
          <Loader2 className="h-10 w-10 animate-spin text-muted-foreground mb-2" />
          <p className="text-muted-foreground">{copy.loading}</p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="w-full h-full rounded-md flex items-center justify-center bg-muted">
        <div className="flex flex-col items-center justify-center">
          <Loader2 className="h-10 w-10 animate-spin text-muted-foreground mb-2" />
          <p className="text-muted-foreground">{discovery[locale].loading}</p>
        </div>
      </div>
    );
  }

  if (hasError) {
    return (
      <div className="w-full h-full rounded-md flex items-center justify-center bg-muted p-4">
        <div className="max-w-md">
          <Alert variant="destructive">
            <AlertCircle className="size-4" />
            <AlertTitle>{copy.error}</AlertTitle>
            <AlertDescription>{discovery[locale].loadError}</AlertDescription>
          </Alert>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative">
      <Map
        mapId={mapId}
        defaultZoom={userLocation ? 13 : 10}
        defaultCenter={userLocation || defaultCenter}
        gestureHandling="greedy"
        style={mapContainerStyle}
        fullscreenControl={false}
        streetViewControl={false}
        mapTypeControl={false}
        zoomControl={true}
        mapTypeId={google.maps.MapTypeId.ROADMAP}
        colorScheme={mapColorScheme}
        renderingType={RenderingType.RASTER}
        // @ts-ignore: onLoad prop is not defined in MapOptions but required to get map instance.
        onLoad={handleMapLoad}
      >
        {/* User location marker with improved styling */}
        {userLocation &&
          typeof userLocation.lat === "number" &&
          typeof userLocation.lng === "number" && (
            <AdvancedMarker position={userLocation} title={copy.yourLocation}>
              <div className="relative">
                <div className="size-4 rounded-full bg-blue-500 border-2 border-white shadow-lg"></div>
                <div
                  className="absolute top-0 left-0 size-4 rounded-full bg-blue-400 opacity-70 animate-ping"
                  style={{ animationDuration: "2s" }}
                ></div>
              </div>
            </AdvancedMarker>
          )}

        {/* Project markers */}
        {projectsWithCoordinates.map((project) => {
          const position = getProjectPosition(project);
          if (
            !position ||
            typeof position.lat !== "number" ||
            typeof position.lng !== "number"
          )
            return null;

          return (
            <AdvancedMarker
              key={project.id}
              title={copy.marker(project.title)}
              position={position}
              onClick={() => setSelectedProject(project)}
            >
              <div
                className="size-5 bg-green-600 rounded-full border-2 border-white flex items-center justify-center text-xs text-white"
                aria-label={copy.marker(project.title)}
              ></div>
            </AdvancedMarker>
          );
        })}

        {/* Custom info window for selected project */}
        {selectedProject &&
          projectsWithCoordinates.includes(selectedProject) &&
          (() => {
            const position = getProjectPosition(selectedProject);
            if (
              !position ||
              typeof position.lat !== "number" ||
              typeof position.lng !== "number"
            )
              return null;
            return (
              <AdvancedMarker position={position} clickable={false}>
                <div className="animate-fadeIn">
                  <ProjectMapInfoWindow
                    locale={locale}
                    project={selectedProject}
                    onClose={() => setSelectedProject(null)}
                  />
                </div>
              </AdvancedMarker>
            );
          })()}
      </Map>

      {/* Always show radius notice when we have user location */}
      {userLocation && (
        <div className="hidden sm:inline absolute top-2 left-1/2 -translate-x-1/2 bg-background/90 backdrop-blur-xs px-3 py-1.5 rounded-full shadow-xs border">
          <span className="text-xs text-center font-medium">
            {copy.distance(radiusMiles)}
          </span>
        </div>
      )}

      {/* Radius control */}
      {userLocation && (
        <>
          <Button
            aria-label={copy.adjust}
            aria-expanded={showRadiusControl}
            onClick={() => setShowRadiusControl(!showRadiusControl)}
            size="sm"
            variant="outline"
            className="absolute bottom-16 left-4 gap-2 shadow-md"
          >
            <Sliders className="size-4" />
            <span className="hidden sm:inline">{copy.adjust}</span>
          </Button>

          {showRadiusControl && (
            <div className="absolute bottom-28 left-4 bg-background/95 backdrop-blur-xs p-4 rounded-lg shadow-md border w-56">
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label
                      htmlFor="radius-slider"
                      className="text-sm font-medium"
                    >
                      {copy.radius}
                    </label>
                    <span className="text-sm font-semibold text-blue-600">
                      {copy.miles(radiusMiles)}
                    </span>
                  </div>
                  <input
                    id="radius-slider"
                    type="range"
                    min={MIN_RADIUS_MILES}
                    max={MAX_RADIUS_MILES}
                    value={radiusMiles}
                    aria-valuetext={copy.miles(radiusMiles)}
                    onChange={(e) => setRadiusMiles(Number(e.target.value))}
                    className="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-600"
                  />
                  <div className="flex justify-between text-xs text-muted-foreground mt-1">
                    <span>{copy.miles(MIN_RADIUS_MILES)}</span>
                    <span>{copy.miles(MAX_RADIUS_MILES)}</span>
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  {copy.inRange(projectsWithCoordinates.length)}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Project count badge */}
      {projectsWithCoordinates.length > 0 && (
        <div className="absolute top-4 left-4 bg-background/90 backdrop-blur-xs px-3 py-1.5 rounded-full shadow-xs border">
          <span className="text-sm font-medium">
            {copy.nearby(projectsWithCoordinates.length)}
          </span>
        </div>
      )}

      {/* Add the animation for info window fade-in */}
      <style jsx global>{`
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translateY(10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        .animate-fadeIn {
          animation: fadeIn 0.3s ease-out forwards;
        }
      `}</style>
    </div>
  );
}

export function ProjectsMapView({
  locale = "en",
  initialProjects,
  projects,
  className,
}: ProjectsMapViewProps) {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) {
    return (
      <p
        className={cn(
          "rounded-md border p-6 text-sm text-muted-foreground",
          className,
        )}
      >
        {discoveryMap[locale].noMap}
      </p>
    );
  }
  return (
    <div
      className={cn(
        "w-full rounded-md border overflow-hidden relative",
        "h-96 sm:h-125 lg:h-150 xl:h-[70vh] 2xl:h-[75vh]",
        className,
      )}
    >
      <APIProvider
        apiKey={apiKey}
        language={locale === "zh" ? "zh-CN" : locale}
      >
        <MapContent
          locale={locale}
          initialProjects={initialProjects}
          projects={projects}
          className={className}
        />
      </APIProvider>
    </div>
  );
}
