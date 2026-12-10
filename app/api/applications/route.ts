// app/api/applications/route.ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

type SortOrder = "asc" | "desc";

/**
 * Utility: coerce values coming from the client filters.
 * - Trims strings
 * - For application_number: if value is numeric-like, coerce to number.
 */
function normalizeFilterValue(key: string, raw: unknown) {
  if (raw === null || raw === undefined) return undefined;

  if (typeof raw === "string") {
    const v = raw.trim();
    if (!v) return undefined;

    if (key === "application_number") {
      // If it's purely digits, coerce to number for numeric Prisma fields.
      // If your Prisma field is a string, Prisma will still accept the string fallback below.
      if (/^\d+$/.test(v)) {
        const n = Number(v);
        if (Number.isFinite(n)) return n;
      }
      return v; // fallback (string column case)
    }

    return v;
  }

  // Allow sending numbers from the client too.
  if (typeof raw === "number" && key === "application_number") {
    return Number.isFinite(raw) ? raw : undefined;
  }

  return raw;
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }
    if (session.user.email !== "muhammad.b.saleem@gmail.com") {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const {
      filter = {},
      page = 1,
      pageSize = 50,
      // Default API sort to newest applications first
      sortBy = "application_date",
      sortOrder = "desc",
      columns = [],
    } = await request.json();

    // Build where clause safely
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const whereClause: any = {};
    Object.entries(filter as Record<string, unknown>).forEach(([key, value]) => {
      const v = normalizeFilterValue(key, value);
      if (v === undefined || v === "") return;

      if (key === "identity_card") {
        // identity_card often exact match
        whereClause[key] = { equals: v };
      } else if (key === "application_number") {
        // If coerced to number, equals:number works for numeric DB fields.
        // If left as string (string column case), equals:string works as well.
        whereClause[key] = { equals: v };
      } else {
        // text fields: partial/insensitive search
        whereClause[key] = { contains: String(v), mode: "insensitive" };
      }
    });

    const baseSelect: Record<string, boolean> = {
      id: true,
      application_number: true,
      application_date: true,
      full_name: true,
      identity_card: true,
      property_number: true,
      block: true,
      society: true,
    };

    const allowedExtraKeys = new Set([
      "father_name",
      "identity_card",
      "type",
      "due_date",
      "issued_date",
      "comments",
      "status",
      "link",
    ]);

    const select: Record<string, boolean> = { ...baseSelect };
    if (Array.isArray(columns)) {
      columns.forEach((col: unknown) => {
        if (typeof col === "string" && allowedExtraKeys.has(col)) {
          select[col] = true;
        }
      });
    }

    // Hardening: only allow sorting by known fields
    const allowedSortFields = new Set([
      "application_number",
      "application_date",
      "full_name",
      "property_number",
      "block",
      "society",
      "father_name",
      "identity_card",
      "type",
      "due_date",
      "issued_date",
      "status",
    ]);

    const safeSortBy = allowedSortFields.has(String(sortBy))
      ? String(sortBy)
      : "application_date";

    const safeSortOrder: SortOrder = String(sortOrder).toLowerCase() === "asc" ? "asc" : "desc";

    const applications = await prisma.application.findMany({
      where: whereClause,
      skip: (page - 1) * pageSize,
      take: pageSize,
      // Rows without a value in the sort column go last in either direction, then newest first.
      orderBy: [
        { [safeSortBy]: { sort: safeSortOrder, nulls: "last" } },
        { id: "desc" },
      ],
      select,
    });

    const totalCount = await prisma.application.count({ where: whereClause });

    return NextResponse.json({ applications, totalCount });
  } catch (error) {
    console.error("Error fetching applications:", error);
    return NextResponse.json(
      { message: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }
    if (session.user.email !== "muhammad.b.saleem@gmail.com") {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const { id, key, value } = (await request.json()) as {
      id?: unknown;
      key?: unknown;
      value?: unknown;
    };

    const applicationId =
      typeof id === "number" ? id : typeof id === "string" ? Number(id) : NaN;
    if (!Number.isFinite(applicationId)) {
      return NextResponse.json({ message: "Invalid id" }, { status: 400 });
    }

    if (typeof key !== "string" || !key.trim()) {
      return NextResponse.json({ message: "Invalid key" }, { status: 400 });
    }

    const allowedKeys = new Set([
      "application_number",
      "application_date",
      "full_name",
      "father_name",
      "identity_card",
      "type",
      "due_date",
      "issued_date",
      "property_number",
      "block",
      "society",
      "comments",
      "status",
      "link",
    ]);

    if (!allowedKeys.has(key)) {
      return NextResponse.json({ message: "Field not editable" }, { status: 400 });
    }

    const dateKeys = new Set(["application_date", "due_date", "issued_date"]);

    function normalizeUpdateValue(field: string, raw: unknown) {
      if (raw === null || raw === undefined) return null;

      if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (!trimmed) return null;

        if (dateKeys.has(field)) {
          const d = new Date(trimmed);
          return Number.isNaN(d.getTime()) ? null : d;
        }

        if (field === "application_number") {
          if (!/^\d+$/.test(trimmed)) return null;
          const n = Number(trimmed);
          return Number.isFinite(n) ? n : null;
        }

        return trimmed;
      }

      if (field === "application_number" && typeof raw === "number") {
        return Number.isFinite(raw) ? raw : null;
      }

      if (dateKeys.has(field) && raw instanceof Date) {
        return Number.isNaN(raw.getTime()) ? null : raw;
      }

      // For everything else, only accept strings (or null above)
      return null;
    }

    const normalized = normalizeUpdateValue(key, value);

    /* eslint-disable @typescript-eslint/no-explicit-any */
    const data: any = { [key]: normalized };

    const application = await prisma.application.update({
      where: { id: applicationId },
      data,
      select: { id: true, [key]: true } as any,
    });

    return NextResponse.json({ application });
  } catch (error) {
    console.error("Error updating application:", error);
    return NextResponse.json(
      { message: "Internal server error" },
      { status: 500 }
    );
  }
}
