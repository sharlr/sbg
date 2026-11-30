package com.nexusrajan.sbge

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** ISO-8601 instant for the server's deviceTimestamp field. */
fun nowIso(): String = Instant.now().toString()

private val timeFmt = DateTimeFormatter.ofPattern("HH:mm")
private val dateFmt = DateTimeFormatter.ofPattern("dd/MM/yyyy")

fun localTime(iso: String?): String = iso?.let {
    runCatching { Instant.parse(it).atZone(ZoneId.systemDefault()).format(timeFmt) }.getOrDefault("")
}.orEmpty()

fun localDate(iso: String?): String = iso?.let {
    runCatching { Instant.parse(it).atZone(ZoneId.systemDefault()).format(dateFmt) }.getOrDefault(it.take(10))
}.orEmpty()

fun hoursMinutes(minutes: Int): String = "${minutes / 60}h ${minutes % 60}m"
