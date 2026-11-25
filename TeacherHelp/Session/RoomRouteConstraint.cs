namespace TeacherHelp.Session;

/// <summary>
/// Ograniczenie trasy <c>{room:room}</c>: pasuje tylko kod istniejącego (nieusuniętego) pokoju,
/// więc endpointy lekcji dla nieznanego pokoju zwracają 404, a parametr <see cref="Room"/> zawsze się wiąże.
/// </summary>
public sealed class RoomRouteConstraint : IRouteConstraint
{
    public bool Match(HttpContext? httpContext, IRouter? route, string routeKey, RouteValueDictionary values, RouteDirection routeDirection) =>
        httpContext?.RequestServices.GetService<RoomRegistry>() is { } rooms
        && values.TryGetValue(routeKey, out var value)
        && rooms.Get(Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture)) is not null;
}
