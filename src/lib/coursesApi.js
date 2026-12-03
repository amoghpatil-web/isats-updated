
import { useEffect, useState } from 'react';
import { apiFetch } from './api';

function filterCoursesByCategory(courses, category) {
  if (!Array.isArray(courses)) return [];

  if (!category) return courses;

  const expectedCategory = String(category).trim().toLowerCase();

  return courses.filter(
    course =>
      String(course?.category || '').trim().toLowerCase() ===
      expectedCategory
  );
}

export async function fetchCourses() {
  const response = await apiFetch('/api/courses', {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
    cache: 'no-store',
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok || payload?.ok !== true) {
    throw new Error(
      payload?.message ||
      payload?.error ||
      `Course API returned HTTP ${response.status}`
    );
  }

  if (!Array.isArray(payload.courses)) {
    throw new Error('Invalid courses payload received from API');
  }

  return payload.courses;
}

export function useCourses(category = null, fallbackCourses = []) {
  const [courses, setCourses] = useState(() =>
    filterCoursesByCategory(fallbackCourses, category)
  );

  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);

      try {
        const allCourses = await fetchCourses();

        if (cancelled) return;

        const matchingCourses = filterCoursesByCategory(
          allCourses,
          category
        );

        if (matchingCourses.length === 0) {
          throw new Error(
            `No course records found for category: ${category}`
          );
        }

        setCourses(matchingCourses);
        setConnected(true);

      } catch (err) {
        if (cancelled) return;

        console.error('[Course API]', {
          category,
          error: err.message,
        });

        setCourses(
          filterCoursesByCategory(fallbackCourses, category)
        );

        setConnected(false);
        setError(err);

      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [category, fallbackCourses]);

  return {
    courses,
    loading,
    connected,
    error,
  };
}
